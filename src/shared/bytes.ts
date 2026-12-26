// The megabytes of the limits and the gigabytes of the quotas are the ones of 1024. With the ones of
// 1000, a file that Windows shows as 25 MB would not fit in a limit of 25 MB.
export const MB = 1024 ** 2;
export const GB = 1024 ** 3;

// For people. The exact number goes too, because the other one can be rounded.
export const describeBytes = (bytes: number) =>
  `${Number((bytes / MB).toFixed(1))} MB (${bytes} bytes)`;
