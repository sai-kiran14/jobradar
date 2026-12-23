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

function driveError(e) {
  const msg = String((e && e.message) || e);
  if (/do not have permission|insufficient.*scope|auth\/drive\.file/i.test(msg)) return new Error(DRIVE_PERMISSION_HELP);
  if (/has not been used|is disabled|accessNotConfigured/i.test(msg)) {
    return new Error('The Google Drive API is off for this script. In the Apps Script editor open Services (+), add "Drive API", then try again.');
  }
  return new Error('Google Drive could not read the file (' + msg.slice(0, 160) + '). Paste the text instead.');
}

const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const DRIVE_PERMISSION_HELP = 'JobRadar does not have permission to read files yet. In the Apps Script editor, run "setup" again and tick the Google Drive box ' +
  '("See, edit, create and delete only the specific Google Drive files you use with this app"). Or paste the text instead.';

function driveAuthorized() {
  try {
    const info = ScriptApp.getAuthorizationInfo(ScriptApp.AuthMode.FULL, [DRIVE_FILE_SCOPE]);
    return info.getAuthorizationStatus() !== ScriptApp.AuthorizationStatus.REQUIRED;
  } catch (e) {
    return true;
  }
}

function convertToText(bytes, mimeType, name) {
  if (!driveAuthorized()) throw new Error(DRIVE_PERMISSION_HELP);
  // The Drive advanced service (see appsscript.json) also switches the Drive API on for the script's project.
  let created;
  try {
    created = Drive.Files.create(
      { name: 'JobRadar resume (temporary) ' + name, mimeType: 'application/vnd.google-apps.document' },
      Utilities.newBlob(bytes, mimeType, name),
      { fields: 'id' },
    );
  } catch (e) {
    throw driveError(e);
  }
  try {
    const res = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + created.id + '/export?mimeType=text%2Fplain', {
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
      muteHttpExceptions: true,
    });
    if (res.getResponseCode() >= 300) {
      let reason = res.getContentText();
      try { reason = JSON.parse(reason).error.message; } catch (ignored) { /* keep the raw text */ }
      throw driveError(new Error(res.getResponseCode() + ' ' + reason));
    }
    return res.getContentText();
  } finally {
    try {
      Drive.Files.remove(created.id);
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
