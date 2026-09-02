// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "../DisputeResolver.sol";

error EtherRejected();

/// @notice Carteira-contrato que REJEITA ETH no receive — usada para testar que `withdraw`
///         reverte com WithdrawFailed e que a divida (pendingWithdrawals) PERSISTE.
contract RejectingReceiver {
    function deposit(DisputeResolver r, uint256 id) external payable {
        r.depositChallengerStake{value: msg.value}(id);
    }

    function doWithdraw(DisputeResolver r, uint256 id) external {
        r.withdraw(id);
    }

    receive() external payable {
        revert EtherRejected();
    }
}
