import { readFile } from "node:fs/promises";

type HomeCopy = (english: string, roomId: string, command: string) => string | undefined;
const identity = (english: string, roomId: string, command: string) => `${roomId}\u0000${command.toUpperCase()}\u0000${english}`;

export async function readHomeCopy(): Promise<HomeCopy> {
  const packet = await readFile(new URL("../../docs/home-copy-packet.md", import.meta.url), "utf8");
  const copy = new Map(packet.split("\n").filter(line => /^\| \x60[\w-]+\x60 \| \x60(?:S1|S2|P):/.test(line)).flatMap(line => {
    const [, , , english, japanese, roomId, commands] = line.split("|").map(cell => cell.trim());
    if (!japanese.startsWith("\x60")) return [];
    return [...commands.matchAll(/\x60([^\x60]+)\x60/g)].map(([, command]) =>
      [identity(english.slice(1, -1), roomId.slice(1, -1), command), japanese.slice(1, -1)] as const);
  }));
  return (english, roomId, command) => copy.get(identity(english, roomId, command));
}
