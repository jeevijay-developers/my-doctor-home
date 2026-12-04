// The ONE place the MR dashboard gets referral and team figures from. Nothing here is wired to the database yet
// (referral codes, signed-up/paying doctors and MR teams arrive with the reworked referral step), so it returns
// empty values and the Home cards show their empty states. Connecting the real data later means changing this
// file only; no component hard-codes a code, link or count.

export interface MrTrialEnding {
  id: string;
  doctorName: string;
  specialty: string;
  city: string;
  daysLeft: number;
  /** "91" + 10 digits, used for the WhatsApp reminder */
  phone: string;
}

export interface MrTeamMember {
  id: string;
  name: string;
  /** ISO date */
  joinedAt: string;
  doctors: number;
}

export interface MrReferral {
  loading: boolean;
  /** null until the MR has a referral code */
  code: string | null;
  link: string | null;
  signedUp: number;
  /** of the signed-up doctors, how many are still on the free trial */
  onTrial: number;
  paying: number;
  trialsEnding: MrTrialEnding[];
  team: MrTeamMember[];
}

const EMPTY: MrReferral = {
  loading: false,
  code: null,
  link: null,
  signedUp: 0,
  onTrial: 0,
  paying: 0,
  trialsEnding: [],
  team: [],
};

export function useMrReferral(): MrReferral {
  return EMPTY;
}
