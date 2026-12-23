/** Returns the package command for a selected external checkpoint source. */
export function checkpointExternalCommand(mode: string): "rewind" | undefined {
  return mode === "pis" || mode === "off" || mode === "" ? undefined : "rewind";
}
