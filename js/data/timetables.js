// ตารางเดินรถ (เวลาออก/ผ่านสถานีหลัก) — ใช้คำนวณว่ารถช้าหรือเร็วกว่าตาราง
// ที่มา: ตารางเดินรถที่เผยแพร่บน thailandee.com, train36.com, rail-thailand.pages.dev (ตรวจ ธ.ค. 2569)
// เวลาอาจเปลี่ยนตามประกาศของ รฟท. — ตรวจสอบที่สายด่วน 1690 ก่อนเดินทาง
// สถานีที่ไม่อยู่ในตาราง ระบบจะประมาณเวลาจากระยะทางระหว่างสถานีที่มีเวลา
// ชื่อสถานีใช้ชื่ออังกฤษตรงกับ js/routes.js

export const TIMETABLES = [
  {
    id: '7', route: 'northern', dir: 1, name: 'ด่วนพิเศษ 7', note: 'รถดีเซลราง กลางวัน',
    times: {
      'Krung Thep Aphiwat': '07:30', 'Don Mueang': '07:45', Rangsit: '07:54', Ayutthaya: '08:23', 'Lop Buri': '09:08',
      'Nakhon Sawan': '10:19', Phichit: '11:23', Phitsanulok: '11:58', Uttaradit: '13:02', 'Sila At': '13:06',
      'Den Chai': '13:54', 'Nakhon Lampang': '15:59', 'Khun Tan': '16:50', Lamphun: '17:32', 'Chiang Mai': '17:50',
    },
  },
  {
    id: '9', route: 'northern', dir: 1, name: 'ด่วนพิเศษ 9', note: 'รถนอน CNR',
    times: {
      'Krung Thep Aphiwat': '18:40', 'Don Mueang': '18:57', Rangsit: '19:07', Ayutthaya: '19:45', 'Lop Buri': '20:43',
      'Nakhon Sawan': '22:20', Phitsanulok: '00:17', 'Sila At': '01:51', 'Den Chai': '02:48', 'Nakhon Lampang': '05:00',
      'Khun Tan': '06:02', Lamphun: '06:50', 'Chiang Mai': '07:15',
    },
  },
  {
    id: '21', route: 'northeastern', dir: 1, name: 'ด่วนพิเศษ 21', note: 'กลางวัน',
    times: {
      'Krung Thep Aphiwat': '06:10', 'Don Mueang': '06:27', Rangsit: '06:37', Ayutthaya: '06:59', Saraburi: '07:34',
      'Kaeng Khoi Jn.': '07:45', 'Pak Chong': '08:44', 'Nakhon Ratchasima': '10:11', 'Thanon Chira Jn.': '10:18',
      'Buri Ram': '11:37', Surin: '12:11', 'Uthumphon Phisai': '13:02', 'Si Sa Ket': '13:20', 'Ubon Ratchathani': '14:00',
    },
  },
  {
    id: '139', route: 'northeastern', dir: 1, name: 'เร็ว 139', note: 'กลางคืน',
    times: {
      'Krung Thep Aphiwat': '19:40', 'Don Mueang': '19:56', Rangsit: '20:07', Ayutthaya: '20:47', 'Ban Phachi Jn.': '21:08',
      Saraburi: '21:31', 'Kaeng Khoi Jn.': '21:44', 'Pak Chong': '22:55', 'Nakhon Ratchasima': '00:39',
      'Thanon Chira Jn.': '00:45', 'Buri Ram': '02:33', Surin: '03:17', 'Uthumphon Phisai': '04:27', 'Si Sa Ket': '04:47',
      'Ubon Ratchathani': '05:40',
    },
  },
  {
    id: '31', route: 'southern', dir: 1, name: 'ด่วนพิเศษ 31', note: 'รถนอน CNR',
    times: {
      'Krung Thep Aphiwat': '16:50', Salaya: '17:23', 'Nakhon Pathom': '17:50', Ratchaburi: '18:47', Phetchaburi: '19:31',
      'Hua Hin': '20:25', 'Prachuap Khiri Khan': '21:41', Chumphon: '00:05', 'Surat Thani': '02:23',
      'Thung Song Junction': '04:18', Phatthalung: '05:53', 'Hat Yai Junction': '07:05',
    },
  },
  {
    id: '275', route: 'eastern', dir: 1, name: 'ธรรมดา 275', note: 'ชั้น 3',
    times: {
      Bangkok: '05:55', Makkasan: '06:20', 'Hua Takhe': '07:03', 'Chachoengsao Junction': '07:40', 'Prachin Buri': '08:46',
      'Kabin Buri': '09:33', 'Sa Kaeo': '10:18', Aranyaprathet: '11:10',
    },
  },
  {
    id: '283', route: 'pattaya', dir: 1, name: 'ธรรมดา 283', note: 'ชั้น 3',
    times: {
      Bangkok: '06:55', Makkasan: '07:16', 'Chachoengsao Junction': '08:59', 'Chon Buri': '09:49',
      'Si Racha Junction': '10:13', Pattaya: '10:35', 'Ban Phlu Ta Luang': '11:20',
    },
  },
];
