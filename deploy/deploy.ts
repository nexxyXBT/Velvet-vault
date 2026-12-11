import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";

const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy } = hre.deployments;

  const deployedVelvetVault = await deploy("VelvetVault", {
    from: deployer,
    log: true,
  });

  console.log(`VelvetVault contract: `, deployedVelvetVault.address);
};

export default func;
func.id = "deploy_velvetVault";
func.tags = ["VelvetVault"];
