// Settings-only shape override: global ui primitives are fully rounded pills;
// inside settings, controls match the card radius. Applied on the shell root
// and on the dialogs that portal out of it.
export const SETTINGS_SCOPE = [
  "[&_[data-slot=select-trigger]]:rounded-md",
  "[&_[data-slot=select-trigger]]:border-border",
  "[&_[data-slot=select-trigger]]:bg-background",
  "[&_[data-slot=input]]:rounded-md",
  "[&_[data-slot=input]]:border-border",
  "[&_[data-slot=input]]:bg-background",
  "[&_[data-slot=textarea]]:rounded-md",
  "[&_[data-slot=textarea]]:border-border",
  "[&_[data-slot=textarea]]:bg-background",
  "[&_[data-slot=button]]:rounded-md",
].join(" ");
