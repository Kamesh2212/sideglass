declare module 'electron-squirrel-startup' {
  /** True when this run was a Squirrel install, update or uninstall event (the module also quits the app). */
  const handled: boolean;
  export default handled;
}
