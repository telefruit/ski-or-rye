export type SerialPacket =
  | { type: 'data'; roll: number; pitch: number; button: boolean }
  | { type: 'ok'; command: string }
  | { type: 'pong' }
  | { type: 'error'; message: string };

export class SerialLineParser {
  private buffer = '';

  public pushChunk(chunk: string): SerialPacket[] {
    this.buffer += chunk;
    const packets: SerialPacket[] = [];

    let newlineIdx = this.buffer.indexOf('\n');
    while (newlineIdx !== -1) {
      const rawLine = this.buffer.slice(0, newlineIdx).trim();
      this.buffer = this.buffer.slice(newlineIdx + 1);
      if (rawLine.length > 0) {
        const parsed = SerialLineParser.parseLine(rawLine);
        if (parsed) packets.push(parsed);
      }
      newlineIdx = this.buffer.indexOf('\n');
    }

    // Sicherheitsbegrenzung gegen korrupte Endloszeilen
    if (this.buffer.length > 512) {
      this.buffer = '';
    }

    return packets;
  }

  public reset(): void {
    this.buffer = '';
  }

  public static parseLine(line: string): SerialPacket | null {
    if (line.startsWith('D:')) {
      const payload = line.slice(2);
      const parts = payload.split(',');
      if (parts.length >= 2) {
        const roll = Number.parseFloat(parts[0]);
        const pitch = Number.parseFloat(parts[1]);
        const btn = parts.length >= 3 ? Number.parseInt(parts[2], 10) === 1 : false;
        if (Number.isFinite(roll) && Number.isFinite(pitch)) {
          return { type: 'data', roll, pitch, button: btn };
        }
      }
      return null;
    }

    if (line.startsWith('OK:')) {
      return { type: 'ok', command: line.slice(3).trim() };
    }

    if (line.startsWith('PONG:')) {
      return { type: 'pong' };
    }

    if (line.startsWith('ERR:')) {
      return { type: 'error', message: line.slice(4).trim() };
    }

    return null;
  }
}
