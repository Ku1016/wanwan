



export const ROOMS = {
  Cafeteria: '餐廳', Weapons: '武器室', LifeSupp: '氧氣室', Nav: '導航室', Shields: '護盾室', Comms: '通訊室', Storage: '儲藏室',
  Admin: '管理室', Electrical: '電力室', LowerEngine: '下引擎室', UpperEngine: '上引擎室', Security: '保全室', Reactor: '反應爐', MedBay: '醫務室',
  Hallway: '走廊',
  
  Launchpad: '發射台', LockerRoom: '更衣室', Laboratory: '實驗室', Balcony: '陽台', Office: '辦公室', Greenhouse: '溫室', Dropship: '登陸艇',
  Decontamination: '消毒室', Outside: '室外', Specimens: '標本室', BoilerRoom: '鍋爐室', VaultRoom: '金庫', Cockpit: '駕駛艙', Armory: '軍械庫',
  Kitchen: '廚房', ViewingDeck: '觀景台', HallOfPortraits: '畫像走廊', CargoBay: '貨艙', Ventilation: '通風室', Showers: '淋浴間',
  Engine: '引擎室', Brig: '禁閉室', MeetingRoom: '會議室', Records: '檔案室', Lounge: '休息室', GapRoom: '平台間', MainHall: '大廳', Medical: '醫務室',
  Decontamination2: '消毒室', Decontamination3: '消毒室',
};


export const TASKS = {
  SwipeCard: '刷卡', FixWiring: '修線路', ClearAsteroids: '清除隕石', AlignEngineOutput: '對齊引擎輸出', SubmitScan: '掃描身體',
  InspectSample: '檢驗樣本', FuelEngines: '加燃料', StartReactor: '啟動反應爐', EmptyChute: '清空滑槽', EmptyGarbage: '倒垃圾',
  UploadData: '下載／上傳資料', CalibrateDistributor: '校準配電器', ChartCourse: '規劃航線', CleanO2Filter: '清氧氣濾網',
  UnlockManifolds: '解鎖歧管', StabilizeSteering: '穩定方向', PrimeShields: '啟動護盾', DivertPower: '轉接電力', VentCleaning: '清通風口',
  
  AssembleArtifact: '組裝文物', SortSamples: '分類樣本', MeasureWeather: '測量天氣', EnterIdCode: '輸入身分代碼', BuyBeverage: '買飲料',
  ProcessData: '處理資料', RunDiagnostics: '執行診斷', WaterPlants: '澆花', MonitorOxygen: '監測氧氣', StoreArtifacts: '存放文物',
  FillCanisters: '填充氣罐', FixWeatherNode: '修理氣象站', InsertKeys: '插入鑰匙', ScanBoardingPass: '掃描登機證', OpenWaterways: '打開水道',
  ReplaceWaterJug: '換水桶', RepairDrill: '修理鑽頭', AlignTelescope: '校準望遠鏡', RecordTemperature: '記錄溫度', RebootWifi: '重啟 Wi-Fi',
  PolishRuby: '擦亮紅寶石', ResetBreakers: '重設斷路器', Decontaminate: '消毒', MakeBurger: '做漢堡', UnlockSafe: '打開保險箱',
  SortRecords: '整理檔案', PutAwayPistols: '收好手槍', FixShower: '修淋浴', CleanToilet: '清廁所', DressMannequin: '幫假人穿衣服',
  PickUpTowels: '撿毛巾', RewindTapes: '倒帶', StartFans: '啟動風扇', DevelopPhotos: '沖洗照片', GetBiggolSword: '拿大劍', PutAwayRifles: '收好步槍',
  
  FixLights: '修電燈', RestoreOxy: '恢復氧氣', ResetReactor: '重設反應爐', ResetSeismic: '重設地震儀', FixComms: '修通訊', StopCharles: '阻止墜機',
};


export const roomZh = (name) => ROOMS[name] ?? String(name ?? '');
export const taskZh = (name) => TASKS[name] ?? String(name ?? '');



export function roomKey(said, rooms = []) {
  const want = String(said ?? '').trim().toLowerCase();
  if (!want) return '';
  const hits = Object.keys(ROOMS).filter((k) => k.toLowerCase() === want || ROOMS[k] === String(said).trim());
  return hits.find((k) => rooms.includes(k)) ?? hits[0] ?? '';
}


export function zh(text) {
  return String(text ?? '').replace(/[A-Za-z][A-Za-z0-9]+/g, (w) => ROOMS[w] ?? TASKS[w] ?? w);
}
