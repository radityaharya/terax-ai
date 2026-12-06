// True while the Shortcuts settings recorder is capturing a key combo, so the
// app-wide shortcut handler stands aside instead of running the command.
let recording = false;

export function setShortcutRecording(value: boolean): void {
  recording = value;
}

export function isShortcutRecording(): boolean {
  return recording;
}
