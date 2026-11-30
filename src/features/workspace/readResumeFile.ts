import { extractTextDocument } from './documentText';
import { extractPdfResume } from './pdfResume';

export const RESUME_FILE_ACCEPT =
  'application/pdf,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.docx';

const MAX_FILE_BYTES = 10 * 1024 * 1024;

export interface ReadResumeFile {
  readonly text: string;
  readonly fileName: string;
  /** DOCX уходит на сервер как текст: источника «docx» у импорта нет. */
  readonly source: 'pdf' | 'text';
}

const isDocx = (file: File) => file.name.toLowerCase().endsWith('.docx');
const isPdf = (file: File) =>
  file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

/** Почему файл не берём ещё до чтения; `null` — берём. */
export function resumeFileRefusal(file: File): string | null {
  if (!isPdf(file) && !isDocx(file)) return 'Выберите файл PDF или DOCX.';
  return file.size > MAX_FILE_BYTES ? 'Файл больше 10 МБ. Выберите файл меньшего размера.' : null;
}

/** PDF и DOCX читаются в браузере; на сервер идёт только извлечённый текст. */
export async function readResumeFile(file: File): Promise<ReadResumeFile> {
  if (isDocx(file)) {
    return { text: await extractTextDocument(file), fileName: file.name, source: 'text' };
  }
  const extracted = await extractPdfResume(file);
  return { text: extracted.text, fileName: extracted.fileName, source: 'pdf' };
}
