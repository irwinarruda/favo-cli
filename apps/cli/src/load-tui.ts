import { keepNativeLibrary } from '@/keep-native-library';

const LibraryPathVariable = 'OPENTUI_LIB_PATH';

export async function loadTui(libraryFolder: string) {
  const library = process.env[LibraryPathVariable] ? undefined : await keepNativeLibrary(libraryFolder);
  if (!library) return import('@favo/client/main');
  try {
    process.env[LibraryPathVariable] = library;
    return await import('@favo/client/main');
  } finally {
    delete process.env[LibraryPathVariable];
  }
}
