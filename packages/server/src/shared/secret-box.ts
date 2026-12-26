/** Locks and opens secrets. In the installed app this is the keychain. */
export type SecretBox = { seal(text: string): Promise<Buffer>; open(data: Buffer): Promise<string> }
