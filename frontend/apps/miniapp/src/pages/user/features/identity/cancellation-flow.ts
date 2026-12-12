import type { CancellationInput, CancellationReceipt } from '../../../../features/identity/api'

export function canClearCancellationAccount(expected: string, current: string) {
  return !current || expected === current
}

export function createCancellationFlow(dependencies: {
  submit: (input: CancellationInput) => Promise<CancellationReceipt>
  status: (challenge: string) => Promise<CancellationReceipt>
  persist: (input: CancellationInput) => void
  clearAccount: () => void
}) {
  async function accept(operation: Promise<CancellationReceipt>) {
    const receipt = await operation
    dependencies.clearAccount()
    return receipt
  }
  return {
    submit(input: CancellationInput) {
      dependencies.persist(input)
      return accept(dependencies.submit(input))
    },
    recover(challenge: string) { return accept(dependencies.status(challenge)) },
  }
}
