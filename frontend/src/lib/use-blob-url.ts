import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '@/api/client';

/** Loads a private file into memory and gives it a temporary address, which is freed afterwards. */
export function useBlobUrl(path: string | null) {
  const query = useQuery({ queryKey: ['blob', path], queryFn: () => api.blob(path!), enabled: path !== null, gcTime: 0, staleTime: Infinity });
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!query.data) return;
    const u = URL.createObjectURL(query.data);
    // The address belongs to this effect, which also frees it.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUrl(u);
    return () => { URL.revokeObjectURL(u); setUrl(null); };
  }, [query.data]);
  return { url, isError: query.isError, type: query.data?.type };
}

export async function download(path: string, fileName: string): Promise<void> {
  const url = URL.createObjectURL(await api.blob(path));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
