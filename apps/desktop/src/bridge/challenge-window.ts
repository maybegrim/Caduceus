export type ChallengePhase = 'working' | 'interactive' | 'done' | 'failed'

export type ChallengeOutcome = 'done' | 'failed' | 'closed' | 'timeout' | 'refused' | 'error'

export interface ChallengeRequest {
  url: string
  required: boolean
  expiresIn?: number
  attempt?: number
}
