import { Download, ExternalLink } from 'lucide-react';
import { type FileInfo, formatBytes } from '@apg/shared';
import { fileUrl } from '../api.ts';
import { Dialog } from './Dialog.tsx';
import { formatTimestamp } from './ui.tsx';

/** Opens a stored file inside the app: PDFs in the browser's viewer, images as they are, Word files to download. */
export function FileViewer({ file, title, onClose }: { file: FileInfo; title: string; onClose: () => void }) {
  const url = fileUrl(file.id);
  const isPdf = file.mimeType === 'application/pdf';
  const isImage = file.mimeType.startsWith('image/');
  return (
    <Dialog
      title={title}
      description={`${file.originalName} · ${formatBytes(file.sizeBytes)} · uploaded ${formatTimestamp(file.uploadedAt)} by ${file.uploadedBy}`}
      size="full"
      onClose={onClose}
      bodyClassName="viewer-body"
      initialFocus=".dialog-foot a"
      footer={
        <>
          <a className="btn btn-outline" href={url} target="_blank" rel="noopener">
            <ExternalLink aria-hidden />
            Open in new tab
          </a>
          <a className="btn btn-primary" href={fileUrl(file.id, true)} download={file.originalName}>
            <Download aria-hidden />
            Download
          </a>
        </>
      }
    >
      {isPdf ? (
        <iframe className="viewer-frame" src={url} title={`${title}: ${file.originalName}`} />
      ) : isImage ? (
        <div className="viewer-image">
          <img src={url} alt={`${title}: ${file.originalName}`} />
        </div>
      ) : (
        <div className="empty-state">
          <p>Word files can't be shown here.</p>
          <p>Download the file to open it in Word.</p>
        </div>
      )}
    </Dialog>
  );
}
