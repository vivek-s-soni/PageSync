import express from 'express';
import multer from 'multer';
import * as controller from '../controllers/documentController.js';

const router = express.Router();

const maxMb = Number(process.env.MAX_FILE_SIZE_MB || 50);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: maxMb * 1024 * 1024,
  },
});

router.post('/upload', upload.any(), controller.uploadDocument);
router.get('/', controller.listDocuments);
router.get('/:id', controller.getDocument);
router.get('/:id/file', controller.getDocumentFile);
router.get('/:id/download', controller.downloadDocument);
router.put(
  '/:id/save',
  upload.any(),
  express.raw({
    type: [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/octet-stream',
    ],
    limit: `${maxMb}mb`,
  }),
  controller.saveDocument
);
router.get('/:id/revisions', controller.getRevisions);
router.put('/:id/revisions/sync', controller.syncRevisions);
router.patch('/:id/revisions/:revisionId/status', controller.updateRevisionStatus);
router.post('/:id/revisions/bulk-status', controller.bulkUpdateRevisions);
router.get('/:id/xml', controller.listXmlFiles);
router.get('/:id/xml-download/*', controller.downloadXmlFile);
router.get('/:id/xml/*', controller.getXmlFile);
router.delete('/:id', controller.deleteDocument);

export default router;
