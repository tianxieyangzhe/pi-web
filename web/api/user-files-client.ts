import type { FileEntry, FilePreview } from '../domain/models';

export const userFilesBase = '/api/me/files';

async function request<T>(url: string, init?: RequestInit, ignoreOutside = false): Promise<T | null> {
  const response = await fetch(url, { ...init, cache: 'no-store' });
  const body = await response.json();
  if (!response.ok) {
    if (ignoreOutside && body.error?.code === 'PATH_OUTSIDE_USER_DIRECTORY') return null;
    throw new Error(body.error?.message ?? '无法读取我的文件');
  }
  return body.data as T;
}

export const userFilesApi = {
  async list(path: string) {
    const listing = (await request<{ path: string; entries: Omit<FileEntry, 'parentPath'>[] }>(`${userFilesBase}?path=${encodeURIComponent(path)}`))!;
    return {
      path: listing.path,
      entries: listing.entries.map(entry => ({ ...entry, parentPath: listing.path })),
      isGitRepository: false,
      truncated: false,
    };
  },
  async read(path: string) {
    return (await request<FilePreview>(`${userFilesBase}/content?path=${encodeURIComponent(path)}`))!;
  },
  async remove(path: string, type: FileEntry['type']) {
    await request<{ deleted: true; path: string }>(userFilesBase, {
      method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path, type }),
    });
  },
  resolve(path: string) {
    return request<{ path: string; type: 'file' | 'directory' }>(`${userFilesBase}/resolve`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }),
    }, true);
  },
};
