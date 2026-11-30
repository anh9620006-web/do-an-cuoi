export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');
let accessToken = '';

function getApiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (apiBaseUrl.endsWith('/api') && normalizedPath.startsWith('/api/')) {
    return `${apiBaseUrl}${normalizedPath.slice('/api'.length)}`;
  }
  return `${apiBaseUrl}${normalizedPath}`;
}

// Gửi yêu cầu JSON và chuyển phản hồi lỗi thành thông báo có thể hiển thị.
export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  const requestOptions: RequestInit = {
    ...init,
    credentials: 'same-origin',
    headers,
  };
  let response = await fetch(getApiUrl(path), requestOptions);

  const isAuthFlow = /\/api\/auth\/(login|register|refresh|logout|forgot-password|reset-password)$/.test(path);
  if (response.status === 401 && !isAuthFlow) {
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      headers.set('Authorization', `Bearer ${accessToken}`);
      response = await fetch(getApiUrl(path), requestOptions);
    }
  }

  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: string } | null;
    if (response.status === 401 && isAuthFlow) accessToken = '';
    throw new ApiError(body?.error || `Yêu cầu thất bại (HTTP ${response.status}).`, response.status);
  }

  if (response.status === 204) {
    if (/\/api\/auth\/logout$/.test(path)) accessToken = '';
    return undefined as T;
  }
  const body = await response.json() as T & { tokens?: { access_token?: string } };
  if (body.tokens?.access_token) accessToken = body.tokens.access_token;
  if (/\/api\/auth\/logout$/.test(path)) accessToken = '';
  return body;
}

async function refreshAccessToken(): Promise<boolean> {
  const response = await fetch(getApiUrl('/api/auth/refresh'), {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
  });
  if (!response.ok) {
    accessToken = '';
    return false;
  }
  const body = await response.json() as { tokens?: { access_token?: string } };
  if (!body.tokens?.access_token) {
    accessToken = '';
    throw new Error('Backend trả phản hồi refresh token không hợp lệ.');
  }
  accessToken = body.tokens.access_token;
  return true;
}
