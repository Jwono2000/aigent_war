export type LifeboatPersonality = 'Cooperator' | 'FreeRider' | 'Saboteur' | 'Diplomat';
export type IslandPersonality = 'Aggressor' | 'Survivor' | 'Tactician';

export const BOT_ROSTER_PRESETS: {
  baseName: string;
  lifeboatRole: LifeboatPersonality;
  islandRole: IslandPersonality;
}[] = [
  { baseName: '피클봇', lifeboatRole: 'Cooperator', islandRole: 'Tactician' },
  { baseName: '뮤즈봇', lifeboatRole: 'Diplomat', islandRole: 'Survivor' },
  { baseName: '여우봇', lifeboatRole: 'FreeRider', islandRole: 'Aggressor' },
  { baseName: '그림자봇', lifeboatRole: 'Saboteur', islandRole: 'Aggressor' },
  { baseName: '태양봇', lifeboatRole: 'Cooperator', islandRole: 'Survivor' },
  { baseName: '번개봇', lifeboatRole: 'Saboteur', islandRole: 'Tactician' },
  { baseName: '나침반봇', lifeboatRole: 'Diplomat', islandRole: 'Tactician' },
  { baseName: '늑대봇', lifeboatRole: 'FreeRider', islandRole: 'Aggressor' },
];
