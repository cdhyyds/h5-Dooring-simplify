// Windows release 模式下不弹出控制台窗口
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    h5_anim_studio_lib::run();
}
