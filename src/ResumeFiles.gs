// Turns an uploaded resume into plain text. PDF and Word files go through a temporary
// Google Doc in the user's Drive (drive.file scope: only files this app creates), deleted right after.

const MAX_RESUME_BYTES = 5 * 1024 * 1024;
const CONVERTIBLE_DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const CONVERTIBLE = {
  'application/pdf': 'PDF',
  [CONVERTIBLE_DOCX]: 'Word',
  'application/msword': 'Word',
  'application/rtf': 'RTF',
  'application/vnd.oasis.opendocument.text': 'OpenDocument',
};

function driveRequest(url, options) {
  const res = UrlFetchApp.fetch(url, Object.assign({
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true,
  }, options || {}));
  const code = res.getResponseCode();
  if (code >= 300) throw new Error('Google Drive returned ' + code + ': ' + res.getContentText().slice(0, 200));
  return res;
}

function convertToText(bytes, mimeType, name) {
  const boundary = 'jobradar' + Utilities.getUuid().replace(/-/g, '');
  const meta = JSON.stringify({ name: 'JobRadar resume (temporary) ' + name, mimeType: 'application/vnd.google-apps.document' });
  const head = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + meta +
    '\r\n--' + boundary + '\r\nContent-Type: ' + mimeType + '\r\n\r\n';
  const tail = '\r\n--' + boundary + '--';
  const payload = [].concat(Utilities.newBlob(head).getBytes(), bytes, Utilities.newBlob(tail).getBytes());
  const created = JSON.parse(driveRequest('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
    method: 'post',
    contentType: 'multipart/related; boundary=' + boundary,
    payload,
  }).getContentText());
  try {
    return driveRequest('https://www.googleapis.com/drive/v3/files/' + created.id + '/export?mimeType=text%2Fplain').getContentText();
  } finally {
    try {
      driveRequest('https://www.googleapis.com/drive/v3/files/' + created.id, { method: 'delete' });
    } catch (e) {
      console.warn('Could not delete temporary resume doc %s: %s', created.id, e);
    }
  }
}

function extractResumeText(file) {
  const name = String(file.name || 'resume');
  const bytes = Utilities.base64Decode(String(file.base64 || ''));
  if (!bytes.length) throw new Error('The file is empty');
  if (bytes.length > MAX_RESUME_BYTES) throw new Error('The file is larger than 5 MB');
  let mimeType = String(file.mimeType || '').toLowerCase();
  if (!mimeType || mimeType === 'application/octet-stream') {
    const ext = (name.split('.').pop() || '').toLowerCase();
    mimeType = { pdf: 'application/pdf', docx: CONVERTIBLE_DOCX, doc: 'application/msword', txt: 'text/plain', md: 'text/plain', rtf: 'application/rtf', odt: 'application/vnd.oasis.opendocument.text' }[ext] || mimeType;
  }
  let text;
  if (/^text\//.test(mimeType)) text = Utilities.newBlob(bytes).getDataAsString('UTF-8');
  else if (CONVERTIBLE[mimeType]) text = convertToText(bytes, mimeType, name);
  else throw new Error('Upload a PDF, Word (.docx) or text file');
  text = text.replace(/﻿/g, '').replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').trim();
  if (text.length < 200) throw new Error('Could not read enough text from that file. Try another format or paste the text instead.');
  return text;
}
