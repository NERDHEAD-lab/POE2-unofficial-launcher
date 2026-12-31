const fs = require("node:fs");

// Keep the builder's registry lookup, command lines, fallback and error handling.
const source = fs.readFileSync("include/installUtil.nsh", "utf8");
const counter = /  # Retry counter[\s\S]*?  OneMoreAttempt:/;
const delay = /    Sleep 1000\r?\n    Goto UninstallLoop/;
if (!counter.test(source) || !delay.test(source)) {
  throw new Error("Review the updated electron-builder uninstall retry loop");
}

const patched = source
  .replace(
    counter,
    "  System::Call 'kernel32::GetTickCount() i.R5'\n  OneMoreAttempt:",
  )
  .replace(delay, "    !insertmacro retryUninstall");
fs.writeFileSync(process.argv[2], patched);
