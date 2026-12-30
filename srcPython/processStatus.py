import psutil

#pip install psutil

def getError():
    import sys

    #exc_info
    type, message, traceback = sys.exc_info()

    #es
    es=[]
    while traceback:
        e={
            'name':traceback.tb_frame.f_code.co_name,
            'filename':traceback.tb_frame.f_code.co_filename,
        }
        es.append(e)
        traceback = traceback.tb_next

    #err
    err={
        'type':type,
        'message':str(message),
        'traceback':es,
    }

    return err


def j2o(v):
    #json轉物件
    import json
    return json.loads(v)


def o2j(v):
    #物件轉json, 非ASCII字元一律寫成\uXXXX(ensure_ascii之預設): 行程名稱與路徑可含未成對之代理碼元(Windows檔名所允許), 原樣輸出時無法以utf-8寫檔, 會使整個查詢失敗
    import json
    return json.dumps(v)


def str2b64(v):
    #字串轉base64字串
    import base64
    v=base64.b64encode(v.encode('utf-8'))
    return str(v,'utf-8')
    

def b642str(v):
    #base64字串轉字串
    import base64
    return base64.b64decode(v).decode('utf-8')


def readText(fn):
    #讀取檔案fn內文字(newline=''不轉換換行, 同原codecs.open; codecs.open於Python 3.14起棄用, 每次執行會於stderr印DeprecationWarning, 混入錯誤訊息之state)
    with open(fn,'r',encoding='utf8',newline='') as f:
        return f.read()


def writeText(fn,str):
    #寫出文字str至檔案fn
    with open(fn,'w',encoding='utf8',newline='') as f:
        f.write(str)


def getVal(fun, dfv=None):
    #逐欄取值: 任何例外(無權限, 查詢途中行程已結束, 其他系統錯誤)皆為dfv, 使單一行程之失敗只影響其該欄, 不使整個查詢失敗
    try:
        return fun()
    except Exception:
        return dfv


def iterProcs(name):
    #列舉名稱相符(不分大小寫)之行程, 依pid排序
    #不用psutil.process_iter(attrs): 其只略過NoSuchProcess與AccessDenied, 任一行程(含名稱不相符者)之其他系統錯誤即中斷整個列舉; 且會對全部行程查username與memory_info
    #建立Process或取名稱失敗者(多為列舉後已結束)無從比對名稱, 略過
    for pid in psutil.pids():
        proc = getVal(lambda: psutil.Process(pid))
        pname = getVal(lambda: proc.name())
        if pname and pname.lower() == name.lower():
            yield proc, pname


def getRam(proc):
    #記憶體(rss, 轉kb), 無法取得為None
    return getVal(lambda: proc.memory_info().rss // 1024)


def getExe(proc):
    #執行檔路徑, 無權限或無路徑(如System回空字串, System Idle Process無權限)為None
    return getVal(lambda: proc.exe() or None)


def getPpidMap():
    #一次取得全部行程之ppid: Windows版psutil之Process.ppid()每次都重做一份全系統行程快照(每個相符行程約5ms), 故共用同一份
    #psutil._psplatform.ppid_map為psutil內部使用之函數(Process.children()), 取不到時回None, 改由各行程自行查詢
    try:
        return psutil._psplatform.ppid_map()
    except Exception:
        return None


def getPpid(proc, ppidMap):
    #父行程pid, 無法取得為None
    try:
        if ppidMap is not None and proc.pid in ppidMap:
            return ppidMap[proc.pid]
        return proc.ppid()
    except Exception:
        return None


def getParentCtime(ppid, cache):
    #ppid所指行程之建立時間(同一ppid只查一次): 數值, 'gone'為該行程不存在, 'unknown'為無法判定
    if ppid not in cache:
        try:
            cache[ppid] = psutil.Process(ppid).create_time()
        except psutil.NoSuchProcess:
            cache[ppid] = 'gone'
        except Exception:
            cache[ppid] = 'unknown'
    return cache[ppid]


def getParentAlive(proc, ppid, cache):
    #父行程是否存活: True存活, False已結束或其pid已被重用, None無法判定或本無父行程
    #判定同psutil之Process.parent(): ppid所指行程不存在, 或其建立時間晚於本行程(ppid已被其他行程重用), 即父行程已不在; 建立時間相同視為存活
    #不直接呼叫parent(): 它每次都重做全系統行程快照並重查建立時間, 每個相符行程約9ms; 且須自行區分False與None
    #使用端只有False才當孤兒處置, 故下列情形一律回None, 不得回False:
    #  ppid取不到, 或ppid為0或自身(System Idle Process與System本無父行程; psutil之parent()對pid 0固定回None, 照其結果會被誤判為False)
    #  本行程之建立時間取不到(AccessDenied, 查詢途中本行程消失等), 或父行程之建立時間因例外(AccessDenied等)無法判定
    if ppid is None or ppid == 0 or ppid == proc.pid:
        return None
    try:
        ctime = proc.create_time()
    except Exception:
        return None
    pctime = getParentCtime(ppid, cache)
    if pctime == 'gone':
        return False
    if pctime == 'unknown':
        return None
    return pctime <= ctime


def listpcs(name, opt):
    result = []
    ppidMap = getPpidMap()
    cache = {}
    for proc, pname in iterProcs(name):
        ppid = getPpid(proc, ppidMap)
        result.append({
            'name': pname,
            'pid': proc.pid,
            'ram': getRam(proc),
            'username': getVal(proc.username),
            'status': getVal(proc.status, 'unknown'),
            'exe': getExe(proc),
            'ppid': ppid,
            'parentAlive': getParentAlive(proc, ppid, cache),
        })

    #print(result)
    #for p in result:
    #    print(f"{p['name']}, PID={p['pid']}, RAM={p['ram']}KB, Username={p['username']}, Status={p['status']}, Exe={p['exe']}, Ppid={p['ppid']}, ParentAlive={p['parentAlive']}")

    return result


def shellListpcs(fpIn, fpOut, opt):
    
    #readText
    c=readText(fpIn)

    #j2o
    rin=j2o(c)
    # print(rin)
    # print(rin['src'])
    # print(rin['pred'])

    #kgn
    rout=listpcs(rin['name'],opt)
    # print(rout)
    
    #o2j
    jout=o2j(rout)
    
    #writeText
    writeText(fpOut,jout)


def core(b64):
    state=''

    try:

        #b642str
        s=b642str(b64)
        # print(s)

        #j2o
        o=j2o(s)
        # print(o)

        #params
        fpIn=o['fpIn']
        fpOut=o['fpOut']
        opt=o['opt']

        #shellKgn
        shellListpcs(fpIn, fpOut, opt)

        state='success'
    except:
        err=getError()
        state='error: '+str(err["message"])

    return state


def setUtf8(f):
    #標準輸出改以utf-8輸出: 導向管線時預設為系統ANSI字碼頁, 使含非ASCII字元(暫存夾路徑, 系統錯誤之原因)之state成亂碼, 或因該字碼頁無法表示而於print拋錯
    #  無法以utf-8表示者(未成對之代理碼元)寫成跳脫碼; 讀取端(wsemi之execProcess)預設以utf-8解碼
    f.reconfigure(encoding='utf-8', errors='backslashreplace')


def run():
    import sys

    #標準輸出與標準錯誤之編碼, 與系統字碼頁無關
    setUtf8(sys.stdout)
    setUtf8(sys.stderr)

    #由外部程序呼叫或直接給予檔案路徑
    state=''
    argv=sys.argv
    #argv=['','']
    if len(argv)==2:
        
        #b64
        b64=sys.argv[1]
        
        #core
        state=core(b64)
        
    else:
        #print(sys.argv)
        state='error: invalid length of argv'
    
    #print & flush
    print(state)
    sys.stdout.flush()


if True:
    #正式版
    
    #run
    run()
    
    
if False:
    #產生測試輸入b64
    
    #inp
    inp={
        'fpIn':'fpIn.json',
        'fpOut':'fpOut.json',
        'opt':{
        },
    }
    # print(o2j(inp))
    
    #str2b64
    b64=str2b64(o2j(inp))
    print(b64)

    #core
    state=core(b64)

    print(state)

