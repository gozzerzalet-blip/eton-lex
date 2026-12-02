import { useQuery } from '@tanstack/react-query';
import { hermes } from '../lib/hermes';
import { HermesAvatar, type HermesState } from './HermesAvatar';

type Props = {
  size?: number;
  state?: HermesState;
  className?: string;
};

/**
 * Avatar del tutor con la personalización guardada por el usuario.
 * Comparte la misma consulta de perfil que el resto de Hermes, así que no
 * añade peticiones y el personaje se ve igual en todas las secciones.
 */
export function HermesTutorAvatar({ size, state, className }: Props) {
  const { data } = useQuery({ queryKey: ['hermes', 'profile'], queryFn: hermes.profile });
  const profile = data?.profile;

  return (
    <HermesAvatar
      size={size}
      state={state}
      className={className}
      shape={profile?.glassesShape}
      color={profile?.glassesColor}
      thickness={profile?.glassesThickness}
      accessory={profile?.accessory}
    />
  );
}

export default HermesTutorAvatar;
