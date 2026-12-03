/* global ctypes, self */
"use strict";

// The file is opened once. Both the kernel-reported name and the subsequent
// reads refer to that descriptor, even if the input path changes meanwhile.
function openedPath(libc, fd, mac) {
  const buffer = ctypes.char.array(mac ? 1024 : 4096)();
  if (mac) {
    const fcntl = libc.declare(
      "fcntl",
      ctypes.default_abi,
      ctypes.int,
      ctypes.int,
      ctypes.int,
      "...",
    );
    // Darwin F_GETPATH. The variadic pointer must carry its native type.
    if (fcntl(fd, 50, buffer.addressOfElement(0)) < 0)
      throw "FILE_NOT_READABLE";
  } else {
    const readlink = libc.declare(
      "readlink",
      ctypes.default_abi,
      ctypes.ssize_t,
      ctypes.char.ptr,
      ctypes.char.ptr,
      ctypes.size_t,
    );
    const n = Number(readlink("/proc/self/fd/" + fd, buffer, buffer.length));
    if (n < 1 || n >= buffer.length) throw "FILE_NOT_READABLE";
  }
  return buffer.readString();
}

function readOpenedFile(nspr, file, limit) {
  const infoType = ctypes.StructType("PRFileInfo64", [
    { type: ctypes.int },
    { size: ctypes.int64_t },
    { created: ctypes.int64_t },
    { modified: ctypes.int64_t },
  ]);
  const stat = nspr.declare(
    "PR_GetOpenFileInfo64",
    ctypes.default_abi,
    ctypes.int,
    ctypes.voidptr_t,
    infoType.ptr,
  );
  const read = nspr.declare(
    "PR_Read",
    ctypes.default_abi,
    ctypes.int32_t,
    ctypes.voidptr_t,
    ctypes.voidptr_t,
    ctypes.int32_t,
  );
  const info = infoType();
  if (stat(file, info.address()) !== 0 || info.type !== 1)
    throw "FILE_NOT_READABLE";
  const size = Number(info.size.toString());
  const modified = info.modified.toString();
  if (size > limit) throw "LIMIT_EXCEEDED";
  if (!size || size < 0) throw "FILE_TYPE_NOT_ALLOWED";
  const bytes = new Uint8Array(size);
  const chunk = new ArrayBuffer(Math.min(size, 128 * 1024));
  let offset = 0;
  for (;;) {
    const count = read(
      file,
      chunk,
      Math.min(chunk.byteLength, size - offset + 1),
    );
    if (count < 0) throw "FILE_NOT_READABLE";
    if (count === 0) break;
    if (offset + count > limit) throw "LIMIT_EXCEEDED";
    if (offset + count > size) throw "WRITE_CONFLICT";
    bytes.set(new Uint8Array(chunk, 0, count), offset);
    offset += count;
  }
  if (stat(file, info.address()) !== 0) throw "FILE_NOT_READABLE";
  if (
    offset !== size ||
    Number(info.size.toString()) !== size ||
    info.modified.toString() !== modified
  )
    throw "WRITE_CONFLICT";
  return bytes.buffer;
}

function readAsset({ path, limit, mac, nsprPath }) {
  const libc = ctypes.open(mac ? "/usr/lib/libSystem.B.dylib" : "libc.so.6");
  try {
    const nspr = ctypes.open(nsprPath);
    try {
      const open = libc.declare(
        "open",
        ctypes.default_abi,
        ctypes.int,
        ctypes.char.ptr,
        ctypes.int,
        "...",
      );
      const close = libc.declare(
        "close",
        ctypes.default_abi,
        ctypes.int,
        ctypes.int,
      );
      const importFile = nspr.declare(
        "PR_ImportFile",
        ctypes.default_abi,
        ctypes.voidptr_t,
        ctypes.int,
      );
      const closeFile = nspr.declare(
        "PR_Close",
        ctypes.default_abi,
        ctypes.int,
        ctypes.voidptr_t,
      );
      // O_RDONLY | O_NONBLOCK | O_CLOEXEC (Darwin and Linux respectively).
      const fd = open(path, mac ? 0x01000004 : 0x80800);
      if (fd < 0)
        throw ctypes.errno === 2 ? "FILE_NOT_FOUND" : "FILE_NOT_READABLE";
      let file;
      try {
        if (openedPath(libc, fd, mac) !== path) throw "FILE_OUTSIDE_WORKSPACE";
        file = importFile(fd);
        if (file.isNull()) throw "FILE_NOT_READABLE";
        return readOpenedFile(nspr, file, limit);
      } finally {
        // PR_ImportFile takes ownership only on success.
        if (file && !file.isNull()) closeFile(file);
        else close(fd);
      }
    } finally {
      nspr.close();
    }
  } finally {
    libc.close();
  }
}

self.onmessage = ({ data }) => {
  try {
    const bytes = readAsset(data);
    self.postMessage({ bytes }, [bytes]);
  } catch (error) {
    self.postMessage({
      error: typeof error === "string" ? error : "FILE_NOT_READABLE",
    });
  }
};
