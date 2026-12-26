const DB_NAME = 'shenlun-fonts-db'
const STORE_NAME = 'fonts'
const DB_VERSION = 1

export interface StoredFontRecord {
  id: string
  name: string
  buffer: ArrayBuffer
  createdAt: number
}

function openFontDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前浏览器不支持 IndexedDB 本地存储'))
      return
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('打开本地字体库失败'))
  })
}

export async function saveFontRecord(record: StoredFontRecord): Promise<void> {
  const db = await openFontDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.objectStore(STORE_NAME).put(record)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('保存本地字体失败'))
  })
}

export async function listFontRecords(): Promise<StoredFontRecord[]> {
  const db = await openFontDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly')
    const req = tx.objectStore(STORE_NAME).getAll()
    req.onsuccess = () => {
      const list = (req.result as StoredFontRecord[]) || []
      list.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
      resolve(list)
    }
    req.onerror = () => reject(req.error ?? new Error('读取本地字体失败'))
  })
}

export async function deleteFontRecord(id: string): Promise<void> {
  const db = await openFontDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.objectStore(STORE_NAME).delete(id)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('删除本地字体失败'))
  })
}
