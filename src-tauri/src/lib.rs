use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{Manager, RunEvent, State};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

struct SidecarState {
    port: Mutex<Option<u16>>,
    child: Mutex<Option<CommandChild>>,
}

#[tauri::command]
fn get_sidecar_port(state: State<'_, SidecarState>) -> Result<u16, String> {
    state
        .port
        .lock()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Sidecar ainda não inicializou a porta.".to_string())
}

fn wait_for_health(port: u16, timeout: Duration) -> bool {
    let url = format!("http://127.0.0.1:{}/health", port);
    let client = match reqwest::blocking::Client::builder()
        .timeout(Duration::from_millis(800))
        .build()
    {
        Ok(c) => c,
        Err(_) => return false,
    };
    let start = Instant::now();
    while start.elapsed() < timeout {
        if let Ok(resp) = client.get(&url).send() {
            if resp.status().is_success() {
                return true;
            }
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    false
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let state = SidecarState {
        port: Mutex::new(None),
        child: Mutex::new(None),
    };

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .manage(state)
        .invoke_handler(tauri::generate_handler![get_sidecar_port])
        .setup(|app| {
            let workspace_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("banff-studio"));
            let _ = std::fs::create_dir_all(&workspace_dir);

            let sidecar_cmd = app
                .shell()
                .sidecar("banff-sidecar")
                .expect("falha ao localizar binário externalBin banff-sidecar")
                .args([
                    "--host",
                    "127.0.0.1",
                    "--port",
                    "0",
                    "--workspace-dir",
                    &workspace_dir.to_string_lossy(),
                ]);

            let (mut rx, child) = sidecar_cmd
                .spawn()
                .expect("falha ao iniciar processo sidecar");

            let app_handle = app.handle().clone();
            {
                let st = app_handle.state::<SidecarState>();
                *st.child.lock().unwrap() = Some(child);
            }

            tauri::async_runtime::spawn(async move {
                while let Some(event) = rx.recv().await {
                    if let CommandEvent::Stdout(line_bytes) = event {
                        let line = String::from_utf8_lossy(&line_bytes);
                        if let Some(port_str) = line.trim().strip_prefix("BANFF_STUDIO_PORT=") {
                            if let Ok(port) = port_str.trim().parse::<u16>() {
                                let ok = wait_for_health(port, Duration::from_secs(15));
                                if ok {
                                    let st = app_handle.state::<SidecarState>();
                                    *st.port.lock().unwrap() = Some(port);
                                }
                            }
                        }
                    }
                }
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("erro ao construir aplicação Tauri");

    app.run(|app_handle, event| {
        if let RunEvent::ExitRequested { .. } | RunEvent::Exit = event {
            let st = app_handle.state::<SidecarState>();
            if let Ok(mut guard) = st.child.lock() {
                if let Some(child) = guard.take() {
                    let _ = child.kill();
                }
            };
        }
    });
}
