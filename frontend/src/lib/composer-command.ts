/** Inserts a slash command at the start so pi parses it as a command. */
export function insertSlashCommand(draft: string, command: string): string {
  const body = draft.replace(/^\s+/, "");
  return body ? `/${command} ${body}` : `/${command} `;
}
