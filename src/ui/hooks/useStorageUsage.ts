import { useEffect, useState } from 'react'
import { capabilities } from '../../platform/capabilities'
import { loadStorageUsage, type StorageUsage } from '../../platform/storage'

export function useStorageUsage(): StorageUsage | null {
  const [usage, setUsage] = useState<StorageUsage | null>(null)
  useEffect(() => {
    // The browser's quota is an extension matter: the website keeps the data in the account.
    if (!capabilities.extension) return
    void loadStorageUsage().then(setUsage)
  }, [])
  return usage
}
