// Song library, kept in this browser (IndexedDB).
let opening;
const open = () => (opening ??= new Promise((resolve, reject) => {
  const req = indexedDB.open("satire-studios", 1);
  req.onupgradeneeded = () => req.result.createObjectStore("songs", { keyPath: "id" });
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
}));
async function run(mode, action) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("songs", mode);
    const req = action(tx.objectStore("songs"));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}
export const allSongs = async () => (await run("readonly", (s) => s.getAll())).sort((a, b) => b.made - a.made);
export const saveSong = (song) => run("readwrite", (s) => s.put(song));
export const removeSong = (id) => run("readwrite", (s) => s.delete(id));
