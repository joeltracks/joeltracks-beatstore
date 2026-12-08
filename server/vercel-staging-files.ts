import { GetObjectCommand, HeadObjectCommand, S3Client, S3ServiceException } from '@aws-sdk/client-s3';
import type { Bindings } from './app.ts';
import { isUUID } from './checkout.ts';

export function createStagingFileStorage(accountId: string, bucket: string, accessKeyId: string, secretAccessKey: string): NonNullable<Bindings['PRIVATE_FILES']> {
  const storage = new S3Client({
    region: 'auto', endpoint: `https://${accountId}.r2.cloudflarestorage.com`, forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey }, requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED', maxAttempts: 2
  });
  const readOptions = () => ({ abortSignal: AbortSignal.timeout(240000) });
  const isMissing = (error: unknown) => error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404;
  function isPinnedBeatFile(key: string) {
    const parts = key.split('/');
    return parts.length === 3 && parts[0] === 'beats' && isUUID(parts[1]) && isUUID(parts[2]);
  }

  return {
    async head(key) {
      if (!isPinnedBeatFile(key)) return null;
      try {
        const result = await storage.send(new HeadObjectCommand({ Bucket: bucket, Key: key }), readOptions());
        return result.ContentLength === undefined ? null : { size: result.ContentLength };
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
    },
    async get(key, options) {
      if (!isPinnedBeatFile(key)) return null;
      const requested = options?.range?.get('Range') ?? undefined;
      try {
        const result = await storage.send(new GetObjectCommand({ Bucket: bucket, Key: key, Range: requested }), readOptions());
        if (!result.Body) return null;
        const body = result.Body.transformToWebStream();
        const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(result.ContentRange ?? '');
        const length = result.ContentLength;
        const offset = match ? Number(match[1]) : 0;
        const size = match ? Number(match[3]) : length;
        if (length === undefined || size === undefined || Boolean(match) !== Boolean(requested) ||
            match && (length !== Number(match[2]) - offset + 1 || offset + length > size)) {
          await body.cancel();
          throw new Error('Invalid staging R2 response');
        }
        return { body, size, etag: result.ETag ?? '', ...(match ? { range: { offset, length } } : {}) };
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
    }
  };
}
