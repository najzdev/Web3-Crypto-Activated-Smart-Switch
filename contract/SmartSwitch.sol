// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title SmartSwitch - pay-per-use activation for a Raspberry Pi GPIO pin
/// @notice Anyone who pays at least `price` wei triggers a DeviceActivated event.
///         A Raspberry Pi listens for that event and switches GPIO 17 on.
contract SmartSwitch {
    /// @dev The Pi script listens for exactly this signature.
    event DeviceActivated(address user, uint256 duration);

    address public owner;
    uint256 public price;      // cost of one activation, in wei
    uint256 public duration;   // how long the device stays on, in seconds

    constructor() {
        owner = msg.sender;
        price = 0.0001 ether;  // 100000000000000 wei - cheap on Sepolia
        duration = 10;         // seconds
    }

    modifier onlyOwner() {
        require(msg.sender == owner, "Not owner");
        _;
    }

    /// @notice Pay to switch the device on for `duration` seconds.
    function activate() external payable {
        require(msg.value >= price, "Not enough ETH sent");
        emit DeviceActivated(msg.sender, duration);
    }

    /// @notice Owner can change the price (in wei).
    function setPrice(uint256 newPrice) external onlyOwner {
        price = newPrice;
    }

    /// @notice Owner can change the on-time (in seconds).
    function setDuration(uint256 newDuration) external onlyOwner {
        require(newDuration > 0 && newDuration <= 3600, "1..3600 seconds");
        duration = newDuration;
    }

    /// @notice Owner collects the ETH people paid.
    function withdraw() external onlyOwner {
        (bool ok, ) = payable(owner).call{value: address(this).balance}("");
        require(ok, "Withdraw failed");
    }
}
