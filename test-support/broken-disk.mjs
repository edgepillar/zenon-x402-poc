// Breaks the disk of a program at random, for as long as a file says so: no space, or no more open files. A write can also end in the middle.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const { BROKEN_FOLDER: folder, BROKEN_RATE_FILE: file } = process.env, { existsSync, readFileSync } = fs, files = new Map();
const rate = () => { try { return existsSync(file) ? Number(readFileSync(file, 'utf8')) : 0; } catch { return 0; } };
const breaks = path => String(path).startsWith(folder) && Math.random() < rate();
const failure = (code, call, path) => Object.assign(new Error(`${code}: ${code === 'ENOSPC' ? 'no space left on device' : 'too many open files'}, ${call} '${path}'`), { code, syscall: call, path });
const isWriting = flags => (typeof flags === 'number' ? (flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT)) !== 0 : /[wax+]/.test(flags ?? 'r'));
const atOpen = (path, flags) => { if (breaks(path)) throw failure(isWriting(flags) && Math.random() < 0.5 ? 'ENOSPC' : 'EMFILE', 'open', path); };

const { openSync, closeSync, writeFileSync, renameSync, mkdirSync, readdirSync, fsyncSync } = fs, real = { ...fs };
fs.openSync = (path, flags, ...rest) => {
  atOpen(path, flags);
  const opened = openSync(path, flags, ...rest);
  files.set(opened, path);
  return opened;
};
fs.closeSync = opened => { files.delete(opened); return closeSync(opened); };
fs.writeFileSync = (target, content, ...rest) => {
  const path = typeof target === 'number' ? files.get(target) : target;
  if (path === undefined || !breaks(path)) return writeFileSync(target, content, ...rest);
  if (typeof target === 'number') writeFileSync(target, String(content).slice(0, Math.floor(Math.random() * String(content).length)));
  throw failure('ENOSPC', 'write', path);
};
fs.fsyncSync = opened => { if (files.has(opened) && breaks(files.get(opened))) throw failure('ENOSPC', 'fsync', files.get(opened)); return fsyncSync(opened); };
fs.renameSync = (from, to) => { if (breaks(from)) throw failure('ENOSPC', 'rename', from); return renameSync(from, to); };
fs.mkdirSync = (path, ...rest) => { if (!real.existsSync(path) && breaks(path)) throw failure('ENOSPC', 'mkdir', path); return mkdirSync(path, ...rest); };
fs.readFileSync = (path, ...rest) => { if (typeof path === 'string' && breaks(path)) throw failure('EMFILE', 'open', path); return readFileSync(path, ...rest); };
fs.readdirSync = (path, ...rest) => { if (breaks(path)) throw failure('EMFILE', 'scandir', path); return readdirSync(path, ...rest); };

const { promises } = fs, { open, rename, mkdir } = promises;
promises.open = async (path, flags, ...rest) => {
  atOpen(path, flags);
  const handle = await open(path, flags, ...rest), { writeFile, sync } = handle;
  handle.writeFile = async content => {
    if (!breaks(path)) return writeFile.call(handle, content);
    await writeFile.call(handle, String(content).slice(0, Math.floor(Math.random() * String(content).length)));
    throw failure('ENOSPC', 'write', path);
  };
  handle.sync = async () => { if (breaks(path)) throw failure('ENOSPC', 'fsync', path); return sync.call(handle); };
  return handle;
};
promises.rename = async (from, to) => { if (breaks(from)) throw failure('ENOSPC', 'rename', from); return rename(from, to); };
promises.mkdir = async (path, ...rest) => { if (!existsSync(path) && breaks(path)) throw failure('ENOSPC', 'mkdir', path); return mkdir(path, ...rest); };
syncBuiltinESMExports();
