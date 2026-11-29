import heroineAvatar from './avatar.webp';
import violetBeatAvatar from './avatars/pfp-violet-beat.png';
import sakuraPulseAvatar from './avatars/pfp-sakura-pulse.png';
import cyberNekoAvatar from './avatars/pfp-cyber-neko.png';
import starlightMaestroAvatar from './avatars/pfp-starlight-maestro.png';
import crimsonTempoAvatar from './avatars/pfp-crimson-tempo.png';

export interface AvatarOption {
  id: string;
  label: string;
  src: string;
}

export const AVATAR_OPTIONS: AvatarOption[] = [
  { id: 'heroine', label: 'Iris Pulse', src: heroineAvatar },
  { id: 'violet-beat', label: 'Violet Beat', src: violetBeatAvatar },
  { id: 'sakura-pulse', label: 'Sakura Pulse', src: sakuraPulseAvatar },
  { id: 'cyber-neko', label: 'Cyber Neko', src: cyberNekoAvatar },
  { id: 'starlight-maestro', label: 'Starlight', src: starlightMaestroAvatar },
  { id: 'crimson-tempo', label: 'Tempo Idol', src: crimsonTempoAvatar },
];

export function getAvatarUrl(avatarId?: string): string {
  const found = AVATAR_OPTIONS.find((a) => a.id === avatarId);
  return found?.src || heroineAvatar;
}
