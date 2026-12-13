import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";

const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy } = hre.deployments;

  const deployedVelvetVault = await deploy("VelvetVaultV4", {
    from: deployer,
    log: true,
  });

  console.log(`VelvetVaultV4 contract: `, deployedVelvetVault.address);
};

export default func;
func.id = "deploy_velvetVaultV4";
func.tags = ["VelvetVaultV4"];
