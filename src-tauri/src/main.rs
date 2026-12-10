#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--service") {
        etier_lib::run_service_daemon();
        return;
    }
    if args.iter().any(|a| a == "--install-service") {
        let _ = etier_lib::run_install_service();
        return;
    }
    if args.iter().any(|a| a == "--uninstall-service") {
        let _ = etier_lib::run_uninstall_service();
        return;
    }

    etier_lib::run()
}
