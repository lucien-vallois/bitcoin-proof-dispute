import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const artifactsDir = path.join(__dirname, '../../artifacts/contracts')
const frontendAbisDir = path.join(__dirname, '../src/abis')

const contracts = [
  {
    name: 'DisputeResolver',
    artifactPath: 'DisputeResolver.sol/DisputeResolver.json',
  },
]

function readJsonArtifact(sourcePath, contractName) {
  if (!fs.existsSync(sourcePath)) {
    throw new Error(
      `Artifact not found for ${contractName}: ${sourcePath}\n` +
        'Run "npm run compile" from the project root first.'
    )
  }

  let artifact
  try {
    artifact = JSON.parse(fs.readFileSync(sourcePath, 'utf8'))
  } catch (error) {
    throw new Error(`Invalid JSON in artifact for ${contractName}: ${sourcePath}\n${error.message}`)
  }

  if (!artifact || typeof artifact !== 'object' || Array.isArray(artifact)) {
    throw new Error(`Invalid artifact shape for ${contractName}: expected a JSON object.`)
  }

  if (!Array.isArray(artifact.abi)) {
    throw new Error(`Invalid artifact ABI for ${contractName}: expected "abi" to be an array.`)
  }

  return {
    abi: artifact.abi,
    contractName:
      typeof artifact.contractName === 'string' && artifact.contractName.length > 0
        ? artifact.contractName
        : contractName,
  }
}

function generateAbi({ name, artifactPath }) {
  const sourcePath = path.join(artifactsDir, artifactPath)
  const targetPath = path.join(frontendAbisDir, `${name}.json`)
  const abiArtifact = readJsonArtifact(sourcePath, name)

  fs.writeFileSync(targetPath, `${JSON.stringify(abiArtifact, null, 2)}\n`, 'utf8')
  console.log(`OK ${name}: ${targetPath}`)
}

function main() {
  console.log('Generating frontend ABIs...')
  fs.mkdirSync(frontendAbisDir, { recursive: true })

  let failureCount = 0

  for (const contract of contracts) {
    try {
      generateAbi(contract)
    } catch (error) {
      failureCount += 1
      console.error(`ERROR ${contract.name}: ${error.message}`)
    }
  }

  if (failureCount > 0) {
    console.error(`ABI generation failed with ${failureCount} error(s).`)
    process.exitCode = 1
    return
  }

  console.log(`ABI generation completed for ${contracts.length} contract(s).`)
}

main()
