import 'fake-indexeddb/auto';
import { DOMParser } from 'linkedom';

// 測試環境沒有瀏覽器的 DOMParser；utils/safe-html.ts 需要它。
globalThis.DOMParser ??= DOMParser as unknown as typeof globalThis.DOMParser;
