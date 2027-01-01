//! The auto-reset event elects one Companion per interactive Windows session.
//! A signal sent while Tauri is starting stays pending until the tray is ready.
use std::{
    io,
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
};
use windows_sys::Win32::{
    Foundation::{GetLastError, ERROR_ALREADY_EXISTS, WAIT_OBJECT_0},
    System::Threading::{CreateEventW, SetEvent, WaitForSingleObject, INFINITE},
};

pub(crate) struct Instance(OwnedHandle);

impl Instance {
    pub(crate) fn acquire(name: &str, background: bool) -> io::Result<Option<Self>> {
        let name: Vec<u16> = name.encode_utf16().chain([0]).collect();
        // SAFETY: null security attributes select the caller's default ACL.
        // Read last-error before any other Windows API call.
        let raw = unsafe { CreateEventW(std::ptr::null(), 0, 0, name.as_ptr()) };
        let status = unsafe { GetLastError() };
        if raw.is_null() {
            return Err(io::Error::from_raw_os_error(status as i32));
        }
        // SAFETY: CreateEventW returned a new, owned handle on either success path.
        let handle = unsafe { OwnedHandle::from_raw_handle(raw) };
        if status != ERROR_ALREADY_EXISTS {
            return Ok(Some(Self(handle)));
        }
        if !background && unsafe { SetEvent(handle.as_raw_handle()) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(None)
    }

    pub(crate) fn listen(self, activate: impl Fn() + Send + 'static) -> io::Result<()> {
        std::thread::Builder::new()
            .name("companion-activation".into())
            .spawn(move || loop {
                // SAFETY: this thread owns the handle for the lifetime of the app.
                if unsafe { WaitForSingleObject(self.0.as_raw_handle(), INFINITE) } != WAIT_OBJECT_0
                {
                    eprintln!("Activation wait failed: {}", io::Error::last_os_error());
                    break;
                }
                activate();
            })?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{process::Command, sync::mpsc, time::Duration};
    use windows_sys::Win32::Foundation::WAIT_TIMEOUT;

    #[test]
    fn secondary_process() {
        let Some(name) = std::env::var_os("WS_INSTANCE_TEST") else {
            return;
        };
        let name = name.to_str().unwrap();
        assert!(name.starts_with(r"Local\WindowStash.test."));
        assert!(Instance::acquire(name, false).unwrap().is_none());
    }

    #[test]
    fn burst_before_setup_and_restart() {
        let name = format!(r"Local\WindowStash.test.{}", std::process::id());
        let primary = Instance::acquire(&name, true).unwrap().unwrap();
        assert!(Instance::acquire(&name, true).unwrap().is_none());
        let poll = || unsafe { WaitForSingleObject(primary.0.as_raw_handle(), 0) };
        assert_eq!(poll(), WAIT_TIMEOUT);
        let children: Vec<_> = (0..16)
            .map(|_| {
                Command::new(std::env::current_exe().unwrap())
                    .args(["--exact", "instance::tests::secondary_process"])
                    .env("WS_INSTANCE_TEST", &name)
                    .stdout(std::process::Stdio::null())
                    .spawn()
                    .unwrap()
            })
            .collect();
        for mut child in children {
            assert!(child.wait().unwrap().success());
        }
        // Many launches while the tray is starting need only one activation.
        assert_eq!(poll(), WAIT_OBJECT_0);
        assert_eq!(poll(), WAIT_TIMEOUT);
        drop(primary);
        let restarted = Instance::acquire(&name, false).unwrap().unwrap();
        let (send, receive) = mpsc::channel();
        restarted.listen(move || send.send(()).unwrap()).unwrap();
        for _ in 0..3 {
            assert!(Instance::acquire(&name, false).unwrap().is_none());
            receive.recv_timeout(Duration::from_secs(3)).unwrap();
        }
    }
}
