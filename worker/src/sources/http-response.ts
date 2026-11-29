import {Buffer} from 'node:buffer';

/** 连接和每次等待读取各有一段超时时间。写入文件期间暂停计时。 */
export function socketTimeout(seconds: number) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  let timer = setTimeout(abort, seconds * 1000);
  return {
    signal: controller.signal,
    restart() {
      clearTimeout(timer);
      timer = setTimeout(abort, seconds * 1000);
    },
    pause() { clearTimeout(timer); },
    close() {
      clearTimeout(timer);
      controller.abort();
    },
  };
}

async function* readBody(response: Response, socket: ReturnType<typeof socketTimeout>) {
  const reader = response.body?.getReader();
  if (!reader) return;
  try {
    for (;;) {
      socket.restart();
      const {done, value} = await reader.read();
      socket.pause();
      if (done) return;
      if (value.length) yield value;
    }
  } finally {
    reader.releaseLock();
  }
}

export async function readResponseBytes(
  response: Response,
  socket: ReturnType<typeof socketTimeout>,
  limit = Infinity,
): Promise<Uint8Array> {
  const pieces: Uint8Array[] = [];
  let total = 0;
  for await (const value of readBody(response, socket)) {
    const piece = value.subarray(0, limit - total);
    pieces.push(piece);
    total += piece.length;
    if (total === limit) break;
  }
  return Buffer.concat(pieces, total);
}

/** Python response.read(size) 填满指定字节数或遇到正文末尾才报告进度。 */
export async function* readMediaChunks(
  response: Response,
  socket: ReturnType<typeof socketTimeout>,
  blockSize: number,
  resumeFromBytes = 0,
  totalBytes: number | null = null,
  onProgress?: (downloadedBytes: number, totalBytes: number) => void,
) {
  let emitted = resumeFromBytes;
  let block = new Uint8Array(blockSize);
  let filled = 0;
  for await (const chunk of readBody(response, socket)) {
    let offset = 0;
    while (offset < chunk.length) {
      const count = Math.min(block.length - filled, chunk.length - offset);
      block.set(chunk.subarray(offset, offset + count), filled);
      filled += count;
      offset += count;
      if (filled === block.length) {
        emitted += filled;
        onProgress?.(emitted, totalBytes ?? emitted);
        yield block;
        block = new Uint8Array(blockSize);
        filled = 0;
      }
    }
  }
  if (filled > 0) {
    emitted += filled;
    onProgress?.(emitted, totalBytes ?? emitted);
    yield block.subarray(0, filled);
  }
}
