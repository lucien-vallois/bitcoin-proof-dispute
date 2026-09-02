import { useCallback } from 'react'
import { useWriteContract, usePublicClient } from 'wagmi'
import type { Abi } from 'viem'
import { DISPUTE_RESOLVER_ADDRESS } from '../config/wagmi'
import DisputeResolverArtifact from '../abis/DisputeResolver.json'

// O artifact gerado para o frontend contem { abi, contractName }; viem/wagmi esperam apenas `abi`.
const DISPUTE_RESOLVER_ABI = DisputeResolverArtifact.abi as Abi
const CONTRACT_ADDRESS = DISPUTE_RESOLVER_ADDRESS as `0x${string}`

export function useDisputeContract() {
  const { writeContractAsync } = useWriteContract()
  const publicClient = usePublicClient()

  const getDisputeCount = useCallback(async () => {
    if (!publicClient) return 0n
    return await publicClient.readContract({
      address: CONTRACT_ADDRESS,
      abi: DISPUTE_RESOLVER_ABI,
      functionName: 'disputeCounter',
    }) as bigint
  }, [publicClient])

  const getDispute = useCallback(async (disputeId: number | bigint) => {
    if (!publicClient) return null
    return await publicClient.readContract({
      address: CONTRACT_ADDRESS,
      abi: DISPUTE_RESOLVER_ABI,
      functionName: 'getDispute',
      args: [BigInt(disputeId)],
    }) as any
  }, [publicClient])

  const getUserDisputeCount = useCallback(async (userAddress: string) => {
    if (!publicClient) return 0n
    return await publicClient.readContract({
      address: CONTRACT_ADDRESS,
      abi: DISPUTE_RESOLVER_ABI,
      functionName: 'getUserDisputeCount',
      args: [userAddress as `0x${string}`],
    }) as bigint
  }, [publicClient])

  const getUserDisputes = useCallback(async (userAddress: string, offset: number, limit: number) => {
    if (!publicClient) return []
    return await publicClient.readContract({
      address: CONTRACT_ADDRESS,
      abi: DISPUTE_RESOLVER_ABI,
      functionName: 'getUserDisputes',
      args: [userAddress as `0x${string}`, BigInt(offset), BigInt(limit)],
    }) as bigint[]
  }, [publicClient])

  const createDispute = useCallback(async (
    challenger: string,
    initialAddress: string,
    finalAddress: string,
    initialAmount: bigint,
    finalAmount: bigint,
    minFinalAmount: bigint,
    stakeAmount: bigint
  ) => {
    return await writeContractAsync({
      address: CONTRACT_ADDRESS,
      abi: DISPUTE_RESOLVER_ABI,
      functionName: 'createDispute',
      args: [
        challenger as `0x${string}`,
        initialAddress,
        finalAddress,
        initialAmount,
        finalAmount,
        minFinalAmount,
      ],
      value: stakeAmount,
    })
  }, [writeContractAsync])

  const depositChallengerStake = useCallback(async (disputeId: number | bigint, stakeAmount: bigint) => {
    return await writeContractAsync({
      address: CONTRACT_ADDRESS,
      abi: DISPUTE_RESOLVER_ABI,
      functionName: 'depositChallengerStake',
      args: [BigInt(disputeId)],
      value: stakeAmount,
    })
  }, [writeContractAsync])

  const submitProof = useCallback(async (
    disputeId: number | bigint,
    initialProof: any,
    finalProof: any,
    attestations: any[]
  ) => {
    return await writeContractAsync({
      address: CONTRACT_ADDRESS,
      abi: DISPUTE_RESOLVER_ABI,
      functionName: 'submitProof',
      args: [
        BigInt(disputeId),
        initialProof,
        finalProof,
        attestations,
      ],
    })
  }, [writeContractAsync])

  // Desafiante contesta com um quorum de atestacoes mais recentes que contradizem a prova.
  const challengeProof = useCallback(async (disputeId: number | bigint, counterAttestations: any[]) => {
    return await writeContractAsync({
      address: CONTRACT_ADDRESS,
      abi: DISPUTE_RESOLVER_ABI,
      functionName: 'challengeProof',
      args: [BigInt(disputeId), counterAttestations],
    })
  }, [writeContractAsync])

  // Finaliza a disputa apos a janela de contestacao.
  const resolve = useCallback(async (disputeId: number | bigint) => {
    return await writeContractAsync({
      address: CONTRACT_ADDRESS,
      abi: DISPUTE_RESOLVER_ABI,
      functionName: 'resolve',
      args: [BigInt(disputeId)],
    })
  }, [writeContractAsync])

  const withdraw = useCallback(async (disputeId: number | bigint) => {
    return await writeContractAsync({
      address: CONTRACT_ADDRESS,
      abi: DISPUTE_RESOLVER_ABI,
      functionName: 'withdraw',
      args: [BigInt(disputeId)],
    })
  }, [writeContractAsync])

  const cancelDispute = useCallback(async (disputeId: number | bigint) => {
    return await writeContractAsync({
      address: CONTRACT_ADDRESS,
      abi: DISPUTE_RESOLVER_ABI,
      functionName: 'cancelDispute',
      args: [BigInt(disputeId)],
    })
  }, [writeContractAsync])

  // Reembolsa o reclamante quando o desafiante nunca deposita (estado CREATED + setup expirado).
  // Sem isto, os fundos do reclamante ficariam presos nesse cenario.
  const refundIfUnfunded = useCallback(async (disputeId: number | bigint) => {
    return await writeContractAsync({
      address: CONTRACT_ADDRESS,
      abi: DISPUTE_RESOLVER_ABI,
      functionName: 'refundIfUnfunded',
      args: [BigInt(disputeId)],
    })
  }, [writeContractAsync])

  const getWithdrawable = useCallback(async (disputeId: number | bigint, userAddress: string) => {
    if (!publicClient) return 0n
    return await publicClient.readContract({
      address: CONTRACT_ADDRESS,
      abi: DISPUTE_RESOLVER_ABI,
      functionName: 'getWithdrawable',
      args: [BigInt(disputeId), userAddress as `0x${string}`],
    }) as bigint
  }, [publicClient])

  const getOwnershipMessage = useCallback(async (disputeId: number | bigint, initial: boolean) => {
    if (!publicClient) return ''
    return await publicClient.readContract({
      address: CONTRACT_ADDRESS,
      abi: DISPUTE_RESOLVER_ABI,
      functionName: 'ownershipMessage',
      args: [BigInt(disputeId), initial],
    }) as string
  }, [publicClient])

  const getDisputeOracleConfig = useCallback(async (disputeId: number | bigint) => {
    if (!publicClient) return [0n, 0n] as const
    return await publicClient.readContract({
      address: CONTRACT_ADDRESS,
      abi: DISPUTE_RESOLVER_ABI,
      functionName: 'getDisputeOracleConfig',
      args: [BigInt(disputeId)],
    }) as readonly [bigint, bigint]
  }, [publicClient])

  return {
    getDisputeCount,
    getDispute,
    getUserDisputeCount,
    getUserDisputes,
    createDispute,
    depositChallengerStake,
    submitProof,
    challengeProof,
    resolve,
    withdraw,
    cancelDispute,
    refundIfUnfunded,
    getWithdrawable,
    getOwnershipMessage,
    getDisputeOracleConfig,
  }
}
