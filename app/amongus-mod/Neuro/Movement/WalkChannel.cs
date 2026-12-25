// FR-32、D-13　隔離協定第二版。背景只碰純值與串流，物理步不等待網路或推論。
using System;
using System.Buffers.Binary;
using System.Collections.Concurrent;
using System.IO;
using System.Threading;
using System.Threading.Channels;
using System.Threading.Tasks;

namespace Neuro.Movement;

internal readonly record struct WalkScope(int Connection, int Round, int Phase, int Goal);
internal sealed record WalkMessage(WalkScope Scope, int Sequence, int[] Words, long At);

internal sealed class WalkChannel
{
    internal readonly WalkScope Start;
    private readonly ConcurrentQueue<WalkMessage> _commands = new();
    private readonly Channel<int[]> _samples = Channel.CreateBounded<int[]>(new BoundedChannelOptions(1) {
        SingleReader = true, SingleWriter = true, FullMode = BoundedChannelFullMode.DropOldest
    });
    private sealed class Reader {
        internal readonly byte[] Bytes=new byte[132];
        internal int Used,Size=4;
    }
    private readonly Reader _orders=new(), _policy=new();
    private int _control, _received, _queued, _closed, _sent;
    private WalkMessage _reply;

    // 一個連線代次與階段只開一個
    internal WalkChannel(WalkScope start) => Start = start;
    internal int Sent => Volatile.Read(ref _sent);
    internal bool Faulted => Volatile.Read(ref _closed) != 0;
    internal bool Pending => !_commands.IsEmpty;

    // 先鎖住出口，再讓背景寫入工作停止。
    internal void Close()
    {
        Interlocked.Exchange(ref _closed, 1);
        _samples.Writer.TryComplete();
    }

    // 只有單一消費端能移走控制事件，同一主執行緒的不同更新入口共用。
    internal bool Take(out WalkMessage command)
    {
        if (!_commands.TryDequeue(out command)) return false;
        Interlocked.Decrement(ref _queued);
        return true;
    }

    // 每份建議只移交一次，接收者仍須檢驗來源與期限。
    internal WalkMessage Reply() => Interlocked.Exchange(ref _reply, null);

    // 觀察僅保留最新值，使用原始發出序號，背景合併不能延長時效。
    internal int Post(WalkScope scope, int[] features, bool reset)
    {
        // 刻意留一個觀察序號缺口，讓背景即使合併了等待幀也會清空 GRU。
        int advance=reset && Sent!=0 ? 2 : 1;
        if (Sent > int.MaxValue-advance || Faulted) { Close(); return 0; }
        int[] data = new int[7+features.Length];
        data[0]=2; data[1]=3; data[2]=scope.Connection; data[3]=scope.Round;
        data[4]=scope.Phase; data[5]=scope.Goal; data[6]=Interlocked.Add(ref _sent,advance);
        features.CopyTo(data,7);
        if (!_samples.Writer.TryWrite(data)) Close();
        return Sent;
    }

    // 封包前四個位元組為本體長度，一律採網路位元序。
    internal static byte[] Encode(int[] words)
    {
        if (words.Length is <7 or >32) throw new InvalidDataException("封包長度錯誤");
        var data = new byte[4+4*words.Length];
        BinaryPrimitives.WriteInt32BigEndian(data,data.Length-4);
        for (int i=0;i<words.Length;i++) BinaryPrimitives.WriteInt32BigEndian(data.AsSpan(4+i*4),words[i]);
        return data;
    }

    // 單一背景讀取端可分次餵入，不依賴讀取邊界。控制有缺口立即使整條連線失效。
    internal void Feed(ReadOnlySpan<byte> input, long at, bool policyOnly=false)
    {
        var reader=policyOnly ? _policy : _orders;
        var _input=reader.Bytes;
        ref int _size=ref reader.Size;
        ref int _used=ref reader.Used;
        while (input.Length != 0 && !Faulted) {
            int n=Math.Min(_size-_used,input.Length);
            input[..n].CopyTo(_input.AsSpan(_used));
            input=input[n..];
            _used+=n;
            if (_used != _size) continue;
            if (_size==4) {
                int size=BinaryPrimitives.ReadInt32BigEndian(_input);
                if (size is not (28 or 32 or 44)) { Close(); return; }
                _size=size+4;
                continue;
            }
            var w=new int[_size/4-1];
            for(int i=0;i<w.Length;i++) w[i]=BinaryPrimitives.ReadInt32BigEndian(_input.AsSpan(4+i*4));
            _size=4;
            _used=0;
            var scope=new WalkScope(w[2],w[3],w[4],w[5]);
            if (w[0]!=2 || scope.Connection!=Start.Connection || scope.Round!=Start.Round ||
                scope.Phase!=Start.Phase || scope.Goal<=0 || w[6]<=0) { Close(); return; }
            var msg=new WalkMessage(scope,w[6],w,at);
            if (policyOnly && w[1]==4 && w.Length==8 && w[7] is >=0 and <=8) {
                if (w[6]<=_received) continue;
                if (w[6]>Sent) { Close(); return; }
                _received=w[6];
                Interlocked.Exchange(ref _reply,msg);
            } else if (!policyOnly && ((w[1]==1 && w.Length==11) || (w[1]==2 && w.Length==7))) {
                if (w[6]!=++_control || Interlocked.Increment(ref _queued)>32) { Close(); return; }
                _commands.Enqueue(msg);
            } else Close();
        }
    }

    // 控制和策略各有一條持續讀取的背景工作。任何一邊結束或截斷都先關閉動作出口。
    internal Task Listen(Stream incoming, Func<long> now, bool policyOnly)
    {
        return Task.Run(async () => {
            var bytes=new byte[1024];
            try {
                while (!Faulted) {
                    int n=await incoming.ReadAsync(bytes,0,bytes.Length);
                    if (n==0) break;
                    Feed(bytes.AsSpan(0,n),now(),policyOnly);
                }
            } catch (Exception e) when (e is IOException or ObjectDisposedException) {
                Close();
            } finally { Close(); }
        });
    }

    // 互不等待的收發兩路。宿主擁有串流，離線或 I/O 失敗一律撤銷，不嘗試重送。
    internal void Connect(Stream incoming, Stream outgoing, Func<long> now)
    {
        _ = Listen(incoming,now,true);
        _ = Task.Run(async () => {
            try {
                await foreach (var words in _samples.Reader.ReadAllAsync()) {
                    if (Faulted) break;
                    await outgoing.WriteAsync(Encode(words));
                    await outgoing.FlushAsync();
                }
            } catch (Exception e) when (e is IOException or ObjectDisposedException) {
                Close();
            } finally { Close(); }
        });
    }
}
