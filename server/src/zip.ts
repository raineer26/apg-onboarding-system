import type { Writable } from 'node:stream';
import zlib from 'node:zlib';

/**
 * A small ZIP writer: entries are added one at a time and written straight to the output, so only one file is in
 * memory at once. No ZIP64, so the whole archive must stay under 4 GB (far beyond this system's data).
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date: Date): { time: number; day: number } {
  const year = Math.max(1980, date.getFullYear());
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    day: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

interface Entry {
  name: Buffer;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  offset: number;
  time: number;
  day: number;
}

const LIMIT = 0xffffffff;
const UTF8_NAMES = 0x0800;

/** Thrown when the output closes before the ZIP is done, for example when someone cancels a download. */
export class OutputClosed extends Error {
  constructor() {
    super('The download was cancelled before it finished.');
  }
}

/** Waits until the output can take more, or rejects when it closes or fails first (a cancelled download never drains). */
function drained(out: Writable): Promise<void> {
  return new Promise((resolve, reject) => {
    const settle = (error?: Error) => {
      out.off('drain', onDrain);
      out.off('close', onClose);
      out.off('error', onError);
      if (error) reject(error);
      else resolve();
    };
    const onDrain = () => settle();
    const onClose = () => settle(new OutputClosed());
    const onError = (error: Error) => settle(error);
    out.on('drain', onDrain);
    out.on('close', onClose);
    out.on('error', onError);
  });
}

export class ZipWriter {
  private offset = 0;
  private readonly entries: Entry[] = [];

  constructor(private readonly out: Writable) {}

  private async write(chunk: Buffer): Promise<void> {
    if (this.out.destroyed || this.out.writableEnded) throw new OutputClosed();
    this.offset += chunk.length;
    if (this.offset > LIMIT) throw new Error('The backup is larger than 4 GB, which this backup format cannot hold.');
    if (!this.out.write(chunk)) await drained(this.out);
  }

  /** Adds one file. `compress` is worth it for the database and text; scans and photos are already compressed. */
  async add(name: string, data: Buffer, options: { compress?: boolean; date?: Date } = {}): Promise<void> {
    const nameBytes = Buffer.from(name.replace(/\\/g, '/'), 'utf8');
    const body = options.compress ? zlib.deflateRawSync(data, { level: 6 }) : data;
    const { time, day } = dosDateTime(options.date ?? new Date());
    const entry: Entry = {
      name: nameBytes,
      method: options.compress ? 8 : 0,
      crc: crc32(data),
      compressedSize: body.length,
      size: data.length,
      offset: this.offset,
      time,
      day,
    };
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(UTF8_NAMES, 6);
    header.writeUInt16LE(entry.method, 8);
    header.writeUInt16LE(time, 10);
    header.writeUInt16LE(day, 12);
    header.writeUInt32LE(entry.crc, 14);
    header.writeUInt32LE(entry.compressedSize, 18);
    header.writeUInt32LE(entry.size, 22);
    header.writeUInt16LE(nameBytes.length, 26);
    header.writeUInt16LE(0, 28);
    await this.write(header);
    await this.write(nameBytes);
    await this.write(body);
    this.entries.push(entry);
  }

  /** Writes the table of contents. Call once, after the last add(). */
  async finish(): Promise<void> {
    const start = this.offset;
    for (const entry of this.entries) {
      const record = Buffer.alloc(46);
      record.writeUInt32LE(0x02014b50, 0);
      record.writeUInt16LE(20, 4);
      record.writeUInt16LE(20, 6);
      record.writeUInt16LE(UTF8_NAMES, 8);
      record.writeUInt16LE(entry.method, 10);
      record.writeUInt16LE(entry.time, 12);
      record.writeUInt16LE(entry.day, 14);
      record.writeUInt32LE(entry.crc, 16);
      record.writeUInt32LE(entry.compressedSize, 20);
      record.writeUInt32LE(entry.size, 24);
      record.writeUInt16LE(entry.name.length, 28);
      record.writeUInt32LE(entry.offset, 42);
      await this.write(record);
      await this.write(entry.name);
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(this.entries.length, 8);
    end.writeUInt16LE(this.entries.length, 10);
    end.writeUInt32LE(this.offset - start, 12);
    end.writeUInt32LE(start, 16);
    await this.write(end);
  }
}
