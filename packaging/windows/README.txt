Meshport for Windows
====================

1. Extract the ZIP and run Install-Meshport.cmd to install or update.
   This closes the current tray client. Finish active transfers first.
2. The installed application is %LOCALAPPDATA%\Programs\Meshport\meshport.exe.
   Future updates use this same location and keep the last binary as .previous.
3. The existing device profile is reused. Do not reset or remove registration.
   Portable mode is still available by running meshport.exe directly.
   For a custom profile, keep using the same MESHPORT_DATA directory.

Data (identity keys, history, logs): %APPDATA%\Meshport
Received files: %USERPROFILE%\Downloads\Meshport (changeable in Settings)

Command line (run from a terminal; output is not shown because this is a GUI
build, use the UI or the log file in the data folder instead):
  meshport.exe --minimized      start in the tray only
  meshport.exe setup --server https://mesh.example.com --enroll mpe_...
  meshport.exe --headless       no window / tray

Windows Defender SmartScreen may warn on first start because the binary is
not code-signed. Choose "More info" -> "Run anyway", or sign the binary in
your release pipeline.
