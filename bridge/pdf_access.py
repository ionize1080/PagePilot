"""Only the workspace's local button can request a password. No MCP input for credentials."""
import hashlib
from pathlib import Path
import os

LOCKED = '[PDF_LOCKED] 在工作区点此 PDF 旁的钥匙，在本机解锁后继续。请勿在聊天中提供密码。'


def _target(workspace_id, path, stamp):
    # A different grant, version, path or installation never inherits this entry.
    item = '\0'.join((str(Path(__file__).resolve()),workspace_id,os.path.normcase(str(path)),stamp))
    return 'PagePilot.PDF/'+hashlib.sha256(item.encode()).hexdigest()


def _read(key):
    if os.name!='nt':
        return None
    import win32cred
    try:
        result=win32cred.CredRead(key,win32cred.CRED_TYPE_GENERIC)
        if result['Persist']!=win32cred.CRED_PERSIST_SESSION:
            return None
        return result['CredentialBlob'].decode('utf-16-le')
    except Exception:
        return None


def _store(key,secret):
    import win32cred
    win32cred.CredWrite(dict(Type=win32cred.CRED_TYPE_GENERIC,TargetName=key,UserName='PagePilot PDF',
                             CredentialBlob=secret,Persist=win32cred.CRED_PERSIST_SESSION),0)


def _forget(key):
    import win32cred
    try:
        win32cred.CredDelete(key,win32cred.CRED_TYPE_GENERIC,0)
    except Exception as e:
        if getattr(e,'winerror',None)!=1168:
            raise ValueError('未能清除本次登录的 PDF 密码。') from None


def _open(path,secret=None):
    import pypdfium2 as pdfium
    try:
        doc=pdfium.PdfDocument(path,password=secret)
    except pdfium.PdfiumError as error:
        if error.err_code==4:
            raise ValueError(LOCKED) from None
        if error.err_code==5:
            raise ValueError('PDF 使用不支持的加密方案。') from None
        raise ValueError('PDF 无法解析，请核对文件是否完整。') from None
    if pdfium.raw.FPDF_GetSecurityHandlerRevision(doc)>=0 and not pdfium.raw.FPDF_GetDocPermissions(doc)&16:
        doc.close()
        raise ValueError('此 PDF 未允许复制内容，已停止提取。')
    return doc


def open_pdf(path,workspace_id=None,stamp=None):
    try:
        return _open(path)
    except ValueError as error:
        if str(error)!=LOCKED or not workspace_id or not stamp:
            raise
    key=_target(workspace_id,path,stamp)
    secret=_read(key)
    if not secret:
        raise ValueError(LOCKED)
    return _open(path,secret)


def prompt(name,parent):
    # Native masked edit. The renderer, model, logs and command line never see the value.
    import win32api as api, win32con as c, win32gui as gui
    child=c.WS_CHILD|c.WS_VISIBLE
    focus=child|c.WS_TABSTOP
    style=c.WS_CAPTION|c.WS_SYSMENU|c.DS_SETFONT|c.DS_MODALFRAME|c.DS_CENTER|c.WS_POPUP
    label=name if len(name)<=40 else name[:22]+'…'+name[-16:]
    form=[['PagePilot · 打开 PDF',(0,0,263,104),style,None,(9,'Microsoft YaHei UI')],
          [130,label,101,(10,9,242,14),child|c.SS_NOPREFIX],
          [129,'',102,(10,27,243,16),focus|c.WS_BORDER|c.ES_AUTOHSCROLL|c.ES_PASSWORD],
          [130,'密码仅用于本次 Windows 登录期间的本机读取。',103,(10,50,243,15),child],
          [128,'取消',c.IDCANCEL,(139,77,54,18),focus|c.BS_PUSHBUTTON],
          [128,'解锁',c.IDOK,(199,77,54,18),focus|c.BS_DEFPUSHBUTTON]]
    answer=[]
    def init(hwnd,msg,wp,lp):
        import ctypes
        gui.SendMessage(gui.GetDlgItem(hwnd,102),c.EM_SETLIMITTEXT,256,0)
        ctypes.windll.user32.SetTimer(ctypes.c_void_p(hwnd),1,120000,None)
        gui.SetFocus(gui.GetDlgItem(hwnd,102))
        return 0
    def finish(hwnd,msg,wp,lp):
        if msg==c.WM_COMMAND:
            button=api.LOWORD(wp)
            if button==c.IDOK:
                answer.append(gui.GetDlgItemText(hwnd,102))
            elif button!=c.IDCANCEL:
                return 0
        gui.EndDialog(hwnd,0)
        return 1
    gui.DialogBoxIndirect(api.GetModuleHandle(None),form,parent,
        {c.WM_INITDIALOG:init,c.WM_COMMAND:finish,c.WM_CLOSE:finish,c.WM_TIMER:finish})
    return answer[0] if answer else None


def manage(validated,workspace_id,file_id,expected_revision,parent=0):
    path,stamp=validated(workspace_id,file_id,expected_revision)
    if path.suffix.lower()!='.pdf' or not expected_revision:
        raise ValueError('请先选择工作区内的 PDF。')
    key=_target(workspace_id,path,stamp)
    if _read(key):
        _forget(key)
        return {'status':'locked'}
    try:
        with _open(path):
            return {'status':'open'}
    except ValueError as error:
        if str(error)!=LOCKED:
            raise
    secret=prompt(path.name,parent)
    if not secret:
        return {'status':'cancelled'}
    try:
        with _open(path,secret):
            validated(workspace_id,file_id,stamp)
    except ValueError as error:
        if str(error)==LOCKED:
            raise ValueError('PDF 密码不正确，未保存。') from None
        raise
    _store(key,secret)
    return {'status':'unlocked'}
