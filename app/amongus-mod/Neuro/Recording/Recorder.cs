using System;
using System.IO;
using BepInEx;
using Google.Protobuf;
using Il2CppInterop.Runtime.Attributes;
using Neuro.Communication.AmongUsAI;
using Neuro.Events;
using Reactor.Utilities.Attributes;
using UnityEngine;

namespace Neuro.Recording;

[RegisterInIl2Cpp, ShipStatusComponent]
public sealed class Recorder : MonoBehaviour
{
    public static Recorder Instance { get; private set; }

    public Recorder(IntPtr ptr) : base(ptr)
    {
    }

    private int _fixedUpdateCalls;
    private string _filePath;
    private FileStream _fileStream;

    private void Awake()
    {
        if (Instance)
        {
            Destroy(this);
            return;
        }

        Instance = this;
    }

    private void Start()
    {
        // 汀晚專案：腳本老師走路的錄影（FULL 版）和
        // 前者只拿來練走路，後者有真人按報告／殺人／鑽通風口的那一刻，拿來練那三個數值
#if FULL
        string recordingsDirectory = Path.Combine(Paths.PluginPath, "NeuroRecordings");
#else
        string recordingsDirectory = Path.Combine(Paths.PluginPath, "NeuroRecordingsHuman");
#endif
        if (!Directory.Exists(recordingsDirectory)) Directory.CreateDirectory(recordingsDirectory);
        // 檔名是秒數，同一秒開兩次會撞名：換一個名字、只建新檔，不截斷已經有的錄影（那是訓練資料）
        string stamp = DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString();
        _filePath = Path.Combine(recordingsDirectory, $"{stamp}.gymbag2");
        for (int n = 2; File.Exists(_filePath); n++) _filePath = Path.Combine(recordingsDirectory, $"{stamp}-{n}.gymbag2");
        _fileStream = new FileStream(_filePath, FileMode.CreateNew);

        WriteAndFlush(Frame.Now(true));
        Frame.Cleanup();
    }

    private void FixedUpdate()
    {
        if (MeetingHud.Instance || Minigame.Instance || ExileController.Instance || PlayerControl.LocalPlayer.Data.IsDead) return;

        if (CommunicationHandler.IsPresentAndConnected)
        {
            Warning("Connected to socket, stopping Recorder");
            Destroy(this);
            return;
        }

        _fixedUpdateCalls++;
        if (_fixedUpdateCalls < 5) return;
        _fixedUpdateCalls = 0;

        WriteAndFlush(Frame.Now());
        Frame.Cleanup();
    }

    private void OnDestroy()
    {
        // Ignore small files
        if (_fileStream.Length < 100000) // ~100KB
        {
            Warning("Recording is too small, deleting.");
            _fileStream.Dispose();
            File.Delete(_filePath);
            return;
        }

        _fileStream.Dispose();
    }

    [HideFromIl2Cpp]
    private void WriteAndFlush(IMessage message)
    {
        _fileStream.Write(BitConverter.GetBytes(message.CalculateSize()), 0, 4);
        message.WriteTo(_fileStream);
        // Warning($"Recorded: {message}");
        _fileStream.Flush();
    }
}