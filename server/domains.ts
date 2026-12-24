export const storefrontOrigin = 'https://www.joeltracks.com';
export const studioOrigin = 'https://studio.joeltracks.com';
export const originalOrigin = 'https://joeltracks.vercel.app';

export function isStorefront(origin: string | undefined): origin is string {
  return origin === storefrontOrigin || origin === originalOrigin;
}
