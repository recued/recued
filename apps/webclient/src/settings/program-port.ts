/** D-425 § 5 and D-426 § 6 — the same program can be given a name or a path. */
import { isProgramPort, type HostnamePublicPortFailure, type HostnameSetProgramResponse } from '@recued/contracts';

export const PROGRAM_PORT_LABEL = 'The port of that program';
export const PROGRAM_PORT_HINT = 'It is the number after the colon in the address the program has on its own computer: '
  + '8791 in http://localhost:8791.';
export const INVALID_PROGRAM_PORT = 'Enter the port of the program: a number from 1 to 65535.';
export const RECUED_PROGRAM_PORT = 'Recued itself uses this port. Enter the port of the other program.';

export const programPort = (typed: string): number | null => {
  const text = typed.trim();
  return /^\d+$/.test(text) && isProgramPort(Number(text)) ? Number(text) : null;
};

const PUBLIC_PORT_FAILURE_COPY: Record<HostnamePublicPortFailure, string> = {
  port_in_use: 'Another program on that computer is using it.',
  permission_denied: 'That computer does not let Recued use it.',
  address_unreachable: 'That computer has no address to open it at.',
  tls_load_failed: 'A certificate could not be read.',
  unknown: 'That computer did not say why.',
};

export const publicPortProblem = ({ port, failure }: HostnameSetProgramResponse['public_port']): string =>
  `port ${String(port)}, by which visitors come in, did not open. `
  + (PUBLIC_PORT_FAILURE_COPY[failure ?? 'unknown'] ?? PUBLIC_PORT_FAILURE_COPY.unknown);
