// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

/// @title PayoutVault
/// @notice Pays forecasting agents their rewards under on-chain rules.
/// @dev The owner is meant to be a Bloxchain governed Account whose only permitted call
///      is `payout`. Bloxchain gates ERC-20 transfers by token contract, not by recipient,
///      so recipient rules live here: only registered payees, per-payout and per-epoch caps,
///      and each HCS grade can be paid once.
contract PayoutVault {
    IERC20 public immutable token;
    address public immutable owner;

    uint256 public perPayoutCap;
    uint256 public epochCap;
    uint64 public immutable epochLength;
    uint64 public immutable genesis;

    mapping(address => bool) public isPayee;
    /// @notice gradeId => paid. gradeId = keccak256(abi.encode(hcsTopicId, hcsSequenceNumber)).
    mapping(bytes32 => bool) public paid;
    /// @notice epoch index => amount paid in that epoch.
    mapping(uint256 => uint256) public paidInEpoch;

    event PayeeSet(address indexed payee, bool allowed);
    event CapsSet(uint256 perPayoutCap, uint256 epochCap);
    event Paid(address indexed payee, uint256 amount, bytes32 indexed gradeId, string hcsTopicId, uint64 hcsSequenceNumber);
    event Swept(address indexed to, uint256 amount);

    error NotOwner();
    error NotPayee(address payee);
    error OverPayoutCap(uint256 amount, uint256 cap);
    error OverEpochCap(uint256 wouldBe, uint256 cap);
    error AlreadyPaid(bytes32 gradeId);
    error ZeroAmount();
    error ZeroAddress();
    error TransferFailed();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(IERC20 token_, address owner_, uint256 perPayoutCap_, uint256 epochCap_, uint64 epochLength_) {
        if (address(token_) == address(0) || owner_ == address(0)) revert ZeroAddress();
        require(epochLength_ > 0, "epoch length");
        token = token_;
        owner = owner_;
        perPayoutCap = perPayoutCap_;
        epochCap = epochCap_;
        epochLength = epochLength_;
        genesis = uint64(block.timestamp);
        emit CapsSet(perPayoutCap_, epochCap_);
    }

    function currentEpoch() public view returns (uint256) {
        return (block.timestamp - genesis) / epochLength;
    }

    function gradeId(string calldata hcsTopicId, uint64 hcsSequenceNumber) public pure returns (bytes32) {
        return keccak256(abi.encode(hcsTopicId, hcsSequenceNumber));
    }

    /// @notice Register or remove an agent payee. Owner-only, so changes go through governance.
    function setPayee(address payee, bool allowed) external onlyOwner {
        if (payee == address(0)) revert ZeroAddress();
        isPayee[payee] = allowed;
        emit PayeeSet(payee, allowed);
    }

    function setCaps(uint256 perPayoutCap_, uint256 epochCap_) external onlyOwner {
        perPayoutCap = perPayoutCap_;
        epochCap = epochCap_;
        emit CapsSet(perPayoutCap_, epochCap_);
    }

    /// @notice Pay an agent for one graded forecast recorded on HCS.
    function payout(address payee, uint256 amount, string calldata hcsTopicId, uint64 hcsSequenceNumber)
        external
        onlyOwner
    {
        if (amount == 0) revert ZeroAmount();
        if (!isPayee[payee]) revert NotPayee(payee);
        if (amount > perPayoutCap) revert OverPayoutCap(amount, perPayoutCap);
        bytes32 id = gradeId(hcsTopicId, hcsSequenceNumber);
        if (paid[id]) revert AlreadyPaid(id);
        uint256 epoch = currentEpoch();
        uint256 wouldBe = paidInEpoch[epoch] + amount;
        if (wouldBe > epochCap) revert OverEpochCap(wouldBe, epochCap);

        paid[id] = true;
        paidInEpoch[epoch] = wouldBe;
        _transfer(payee, amount);
        emit Paid(payee, amount, id, hcsTopicId, hcsSequenceNumber);
    }

    /// @notice Return funds to the governed Account (e.g. to retire the vault).
    function sweep(uint256 amount) external onlyOwner {
        _transfer(owner, amount);
        emit Swept(owner, amount);
    }

    function _transfer(address to, uint256 amount) private {
        (bool ok, bytes memory data) = address(token).call(abi.encodeCall(IERC20.transfer, (to, amount)));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
    }
}
