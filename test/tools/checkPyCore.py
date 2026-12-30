#-*- coding: utf-8 -*-
#srcPython/processStatus.py之檢查: 以替身重現無法自然觸發之情形(查詢各欄拋錯, 途中結束, 系統錯誤原因為本地語言等)
#不入npm test(需有psutil之Python環境), 改動srcPython或升級psutil而重建執行檔前執行:
#  <venv之python> -B test/tools/checkPyCore.py [processStatus.py之路徑]
#離開碼0且末行為failed=0者為通過
import contextlib
import ctypes
import importlib.util
import io
import json
import os
import sys
import tempfile

import psutil

sys.dont_write_bytecode = True
sys.stdout.reconfigure(encoding='utf-8', errors='backslashreplace')

fdRoot = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
fpSrc = sys.argv[1] if len(sys.argv) > 1 else os.path.join(fdRoot, 'srcPython', 'processStatus.py')

me = os.getpid()
P = psutil.Process
PP = psutil._psplatform.Process #memory_info與ppid於公開層經包裝, 須於平台層替換
nameMe = P(me).name()
keys = ['name', 'pid', 'ram', 'username', 'status', 'exe', 'ppid', 'parentAlive']
nPass = 0
fails = []


def check(label, ok, info=''):
    global nPass
    if ok:
        nPass += 1
    else:
        fails.append(label)
        print('FAIL', label, str(info)[:300])


def runMain(m, argv):
    #執行run, 標準輸出為cp950(同導向管線時之系統字碼頁), 回傳其輸出之位元組
    buf = io.BytesIO()
    out = io.TextIOWrapper(buf, encoding='cp950')
    bak = sys.argv
    sys.argv = ['processStatus'] + argv
    try:
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.TextIOWrapper(io.BytesIO(), encoding='cp950')):
            m()
            out.flush()
    finally:
        sys.argv = bak
    return buf.getvalue()


def load():
    #載入原始碼(其末段即執行run, 引數不足只印一行)
    spec = importlib.util.spec_from_file_location('processStatusSrc', fpSrc)
    m = importlib.util.module_from_spec(spec)
    runMain(lambda: spec.loader.exec_module(m), [])
    return m


@contextlib.contextmanager
def patch(obj, name, fun):
    bak = getattr(obj, name)
    setattr(obj, name, fun(bak))
    try:
        yield
    finally:
        setattr(obj, name, bak)


def failOn(pids, genErr):
    #令指定pid之方法拋錯, 其餘照常
    def wrap(bak):
        def f(self, *a, **k):
            if self.pid in pids:
                raise genErr(self.pid)
            return bak(self, *a, **k)
        return f
    return wrap


def query(m):
    try:
        return m.listpcs(nameMe, {}), None
    except Exception as e:
        return None, e


def getMe(rs):
    r = [v for v in rs or [] if v['pid'] == me]
    return r[0] if len(r) == 1 else None


m = load()
errs = {
    'AccessDenied': lambda pid: psutil.AccessDenied(pid),
    'NoSuchProcess': lambda pid: psutil.NoSuchProcess(pid),
    'OSError': lambda pid: ctypes.WinError(31),
}

#基準: 本行程各欄皆有值
rs, err = query(m)
base = getMe(rs)
check('baseline', base is not None and list(base) == keys and all(v is not None for v in base.values()), err or base)

#單一欄位查詢失敗: 仍列出, 只有該欄為null(status為unknown), 其餘欄位不變
for meth, key, dfv in [('memory_info', 'ram', None), ('username', 'username', None), ('status', 'status', 'unknown'), ('exe', 'exe', None), ('create_time', 'parentAlive', None)]:
    for kind, genErr in errs.items():
        with patch(PP if meth == 'memory_info' else P, meth, failOn({me}, genErr)):
            rs, err = query(m)
        r = getMe(rs)
        exp = {**base, key: dfv}
        same = r is not None and list(r) == keys and all(r[k] == exp[k] for k in keys if k != 'ram' or key == 'ram')
        check(f'{meth} raises {kind}', same, err or r)

#查詢途中結束: 比對名稱後各欄皆查不到者仍列出, 不影響整個查詢
gone = failOn({me}, errs['NoSuchProcess'])
with patch(PP, 'memory_info', gone), patch(P, 'username', gone), patch(P, 'status', gone), patch(P, 'exe', gone), patch(P, 'create_time', gone):
    rs, err = query(m)
r = getMe(rs)
check('ended after the name is matched', r is not None and [r[k] for k in ['ram', 'username', 'status', 'exe', 'parentAlive']] == [None, None, 'unknown', None, None], err or r)

#名稱取不到者略過; 名稱不相符之行程(System)查詢失敗不影響結果
for kind, genErr in errs.items():
    with patch(P, 'name', failOn({me}, genErr)):
        rs, err = query(m)
    check(f'name raises {kind} is skipped', err is None and getMe(rs) is None, err)
    for meth in ['name', 'username', 'memory_info']:
        with patch(PP if meth == 'memory_info' else P, meth, failOn({4}, genErr)):
            rs, err = query(m)
        check(f'unrelated {meth} raises {kind}', getMe(rs) is not None, err)

#ppid: 快照不可用時改由各行程自行查詢, 仍取不到為null而parentAlive亦為null
def raiseAll(bak):
    def f(*a, **k):
        raise ctypes.WinError(31)
    return f


with patch(psutil._psplatform, 'ppid_map', raiseAll):
    check('snapshot is unavailable', m.getPpidMap() is None)
with patch(m, 'getPpidMap', lambda bak: lambda: None):
    r = getMe(query(m)[0])
    check('ppid without the snapshot', r is not None and r['ppid'] == base['ppid'] and r['parentAlive'] is True, r)
    with patch(PP, 'ppid', failOn({me}, errs['AccessDenied'])):
        rs, err = query(m)
r = getMe(rs)
check('ppid is unavailable', r is not None and r['ppid'] is None and r['parentAlive'] is None, err or r)

#parentAlive: 父行程查詢失敗為null, 父行程不存在為false; 建立時間相同為存活, 晚於本行程(pid已被重用)為false
ppid = base['ppid']
for kind, exp in [('AccessDenied', None), ('OSError', None), ('NoSuchProcess', False)]:
    with patch(P, 'create_time', failOn({ppid}, errs[kind])):
        r = getMe(query(m)[0])
    check(f'parent raises {kind}', r is not None and r['parentAlive'] is exp, r)
ctime = P(me).create_time()
for label, d, exp in [('same', 0, True), ('later', 1, False)]:
    with patch(P, 'create_time', lambda bak: lambda self: ctime + d if self.pid == ppid else bak(self)):
        r = getMe(query(m)[0])
    check(f'parent create time is {label}', r is not None and r['parentAlive'] is exp, r)

#parentAlive與psutil之Process.parent()等價(全部行程, 本無父行程者除外)
ppidMap = m.getPpidMap()
nEq = 0
for pid in psutil.pids():
    try:
        p = P(pid)
        pp = ppidMap[pid]
        if pp == 0 or pp == pid:
            check(f'pid {pid} has no parent', m.getParentAlive(p, pp, {}) is None)
            continue
        exp = p.parent() is not None
        got = m.getParentAlive(p, pp, {})
    except (psutil.Error, KeyError):
        continue #列舉後結束或無權限
    nEq += 1
    if got is not None and got != exp:
        check(f'pid {pid} differs from Process.parent()', False, (got, exp))
check('compared with Process.parent()', nEq > 20, nEq)

#輸出: 含未成對之代理碼元(Windows檔名所允許)時仍可寫檔並還原; 經run之state為utf-8, 與標準輸出原本之編碼無關
with tempfile.TemporaryDirectory() as fd:
    fpIn = os.path.join(fd, 'i.json')
    fpOut = os.path.join(fd, 'o.json')
    m.writeText(fpIn, json.dumps({'name': nameMe}))
    b64 = m.str2b64(json.dumps({'fpIn': fpIn, 'fpOut': fpOut, 'opt': {}}))
    fpBad = 'C:\\測試\ud800😀.exe'
    with patch(P, 'exe', lambda bak: lambda self: fpBad if self.pid == me else bak(self)):
        out = runMain(m.run, [b64])
    check('surrogate state', out.strip() == b'success', out)
    txt = m.readText(fpOut) if os.path.exists(fpOut) else ''
    r = getMe(json.loads(txt)) if txt else None
    check('surrogate output', r is not None and r['exe'] == fpBad, r)
    for label, msg in [('system reason', None), ('chinese', '存取被拒。'), ('japanese', 'アクセスが拒否されました。'), ('emoji', '😀'), ('surrogate', 'a\ud800b')]:
        e = ctypes.WinError(5) if msg is None else Exception(msg)

        def raiseErr(*a):
            raise e
        with patch(m, 'listpcs', lambda bak: raiseErr):
            try:
                out = runMain(m.run, [b64])
            except Exception as ee:
                check(f'state with {label}', False, repr(ee))
                continue
        exp = f'error: {e}'.encode('utf-8', 'backslashreplace')
        check(f'state with {label}', out.strip() == exp, out)

print(f'python={sys.version.split()[0]} psutil={psutil.__version__} parents={nEq} passed={nPass} failed={len(fails)}')
sys.exit(1 if fails else 0)
