#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;
#[cfg(windows)]
use std::os::windows::process::CommandExt;

use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{Manager, RunEvent, State};

struct SidecarState {
    port: Mutex<Option<u16>>,
    error: Mutex<Option<String>>,
    child: Mutex<Option<Child>>,
}

#[derive(Serialize)]
struct SidecarStatusPayload {
    status: String,
    port: Option<u16>,
    error: Option<String>,
}

#[tauri::command]
fn get_sidecar_status(state: State<'_, SidecarState>) -> SidecarStatusPayload {
    let port = state.port.lock().ok().and_then(|g| *g);
    let err = state.error.lock().ok().and_then(|g| g.clone());
    let status = if port.is_some() {
        "ready".to_string()
    } else if err.is_some() {
        "error".to_string()
    } else {
        "starting".to_string()
    };
    SidecarStatusPayload {
        status,
        port,
        error: err,
    }
}

#[tauri::command]
fn get_sidecar_port(state: State<'_, SidecarState>) -> Result<u16, String> {
    if let Some(err) = state.error.lock().map_err(|e| e.to_string())?.clone() {
        return Err(err);
    }
    state
        .port
        .lock()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Sidecar ainda inicializando.".to_string())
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

fn resolve_sidecar_executable(app: &tauri::App) -> Result<PathBuf, String> {
    let exe_name = if cfg!(windows) {
        "banff-sidecar.exe"
    } else {
        "banff-sidecar"
    };

    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Ok(res_dir) = app.path().resource_dir() {
        candidates.push(res_dir.join("sidecar_bundle").join(exe_name));
        candidates.push(res_dir.join("binaries").join("sidecar_bundle").join(exe_name));
    }
    if let Ok(curr_exe) = std::env::current_exe() {
        if let Some(parent) = curr_exe.parent() {
            candidates.push(parent.join("sidecar_bundle").join(exe_name));
            candidates.push(parent.join("resources").join("sidecar_bundle").join(exe_name));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("binaries").join("sidecar_bundle").join(exe_name));
        candidates.push(cwd.join("src-tauri").join("binaries").join("sidecar_bundle").join(exe_name));
        candidates.push(cwd.join("sidecar").join("dist").join("banff-sidecar").join(exe_name));
    }

    for cand in &candidates {
        if cand.is_file() {
            #[cfg(unix)]
            {
                if let Ok(meta) = std::fs::metadata(cand) {
                    let mut perms = meta.permissions();
                    let mode = perms.mode();
                    if mode & 0o111 == 0 {
                        perms.set_mode(mode | 0o755);
                        let _ = std::fs::set_permissions(cand, perms);
                    }
                }
            }
            return Ok(cand.clone());
        }
    }

    let searched = candidates
        .iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("\n  - ");
    Err(format!(
        "Executável do sidecar '{}' não encontrado nos caminhos:\n  - {}",
        exe_name, searched
    ))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let state = SidecarState {
        port: Mutex::new(None),
        error: Mutex::new(None),
        child: Mutex::new(None),
    };

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(state)
        .invoke_handler(tauri::generate_handler![get_sidecar_port, get_sidecar_status])
        .setup(|app| {
            let workspace_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("banff-studio"));
            let _ = std::fs::create_dir_all(&workspace_dir);

            let app_handle = app.handle().clone();

            let sidecar_exe = match resolve_sidecar_executable(app) {
                Ok(path) => path,
                Err(msg) => {
                    let st = app_handle.state::<SidecarState>();
                    if let Ok(mut g) = st.error.lock() {
                        *g = Some(msg);
                    }
                    return Ok(());
                }
            };

            let mut cmd = Command::new(&sidecar_exe);
            if let Some(parent) = sidecar_exe.parent() {
                cmd.current_dir(parent);
            }
            cmd.args([
                "--host",
                "127.0.0.1",
                "--port",
                "0",
                "--workspace-dir",
                &workspace_dir.to_string_lossy(),
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

            #[cfg(windows)]
            {
                const CREATE_NO_WINDOW: u32 = 0x0800_0000;
                cmd.creation_flags(CREATE_NO_WINDOW);
            }

            let mut child = match cmd.spawn() {
                Ok(c) => c,
                Err(e) => {
                    let st = app_handle.state::<SidecarState>();
                    if let Ok(mut g) = st.error.lock() {
                        *g = Some(format!(
                            "Falha ao iniciar sidecar ({}): {}",
                            sidecar_exe.display(),
                            e
                        ));
                    }
                    return Ok(());
                }
            };

            let stdout = child.stdout.take();
            let stderr = child.stderr.take();

            {
                let st = app_handle.state::<SidecarState>();
                if let Ok(mut g) = st.child.lock() {
                    *g = Some(child);
                }
            }

            let stderr_buf: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
            if let Some(err_pipe) = stderr {
                let stderr_clone = Arc::clone(&stderr_buf);
                std::thread::spawn(move || {
                    let reader = BufReader::new(err_pipe);
                    for line in reader.lines().map_while(Result::ok) {
                        if let Ok(mut buf) = stderr_clone.lock() {
                            if buf.len() < 50 {
                                buf.push(line);
                            }
                        }
                    }
                });
            }

            if let Some(out_pipe) = stdout {
                let stderr_clone = Arc::clone(&stderr_buf);
                std::thread::spawn(move || {
                    let reader = BufReader::new(out_pipe);
                    let mut found_port = false;
                    for line in reader.lines().map_while(Result::ok) {
                        if let Some(port_str) = line.trim().strip_prefix("BANFF_STUDIO_PORT=") {
                            if let Ok(port) = port_str.trim().parse::<u16>() {
                                found_port = true;
                                if wait_for_health(port, Duration::from_secs(20)) {
                                    let st = app_handle.state::<SidecarState>();
                                    if let Ok(mut g) = st.port.lock() {
                                        *g = Some(port);
                                    }
                                } else {
                                    let st = app_handle.state::<SidecarState>();
                                    if let Ok(mut g) = st.error.lock() {
                                        *g = Some(format!(
                                            "Sidecar anunciou porta {}, mas /health não respondeu em 20s.",
                                            port
                                        ));
                                    }
                                }
                            }
                        }
                    }

                    if !found_port {
                        let err_output = stderr_clone
                            .lock()
                            .map(|b| b.join("\n"))
                            .unwrap_or_default();
                        let st = app_handle.state::<SidecarState>();
                        let already_has_port = st.port.lock().ok().and_then(|g| *g).is_some();
                        if !already_has_port {
                            if let Ok(mut g) = st.error.lock() {
                                if g.is_none() {
                                    *g = Some(format!(
                                        "Sidecar encerrou antes de anunciar a porta HTTP.\n{}",
                                        err_output
                                    ));
                                }
                            }
                        }
                    }
                });
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("erro ao construir aplicação Tauri");

    app.run(|app_handle, event| {
        if let RunEvent::ExitRequested { .. } | RunEvent::Exit = event {
            let maybe_child = {
                let st = app_handle.state::<SidecarState>();
                let taken = if let Ok(mut guard) = st.child.lock() {
                    guard.take()
                } else {
                    None
                };
                taken
            };
            if let Some(mut child) = maybe_child {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    });
}
