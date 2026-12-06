// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Samrajya} from "../src/Samrajya.sol";
import {SetupFacet, ActionFacet, DiplomacyFacet, ViewFacet, ChronicleFacet} from "../src/Facets.sol";
import {Resource} from "../src/Resource.sol";

/// @notice Deploys the Samrajya router with its four facets wired in (used by tests).
library GameDeployer {
    function deploy(Resource[4] memory t) internal returns (Samrajya game) {
        game = new Samrajya(t);
        game.setFacet(address(new SetupFacet()), setupSelectors());
        game.setFacet(address(new ActionFacet()), actionSelectors());
        game.setFacet(address(new DiplomacyFacet()), diplomacySelectors());
        game.setFacet(address(new ViewFacet()), viewSelectors());
        bytes4[] memory n = new bytes4[](1);
        n[0] = ChronicleFacet.note.selector;
        game.setFacet(address(new ChronicleFacet()), n);
    }

    function setupSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](6);
        s[5] = SetupFacet.setPaused.selector;
        s[0] = SetupFacet.setWiring.selector;
        s[1] = SetupFacet.addCountries.selector;
        s[2] = SetupFacet.setPlayers.selector;
        s[3] = SetupFacet.start.selector;
        s[4] = SetupFacet.forceEndTurn.selector;
    }

    function actionSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](5);
        s[0] = ActionFacet.build.selector;
        s[1] = ActionFacet.upgrade.selector;
        s[2] = ActionFacet.move.selector;
        s[3] = ActionFacet.swap.selector;
        s[4] = ActionFacet.say.selector;
    }

    function diplomacySelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](3);
        s[0] = DiplomacyFacet.proposeTrade.selector;
        s[1] = DiplomacyFacet.respondTrade.selector;
        s[2] = DiplomacyFacet.endTurn.selector;
    }

    function viewSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](31);
        s[30] = ViewFacet.paused.selector;
        s[0] = ViewFacet.admin.selector;
        s[1] = ViewFacet.tokens.selector;
        s[2] = ViewFacet.bank.selector;
        s[3] = ViewFacet.names.selector;
        s[4] = ViewFacet.agents.selector;
        s[5] = ViewFacet.playerName.selector;
        s[6] = ViewFacet.playerOf.selector;
        s[7] = ViewFacet.order.selector;
        s[8] = ViewFacet.round.selector;
        s[9] = ViewFacet.maxRounds.selector;
        s[10] = ViewFacet.started.selector;
        s[11] = ViewFacet.finished.selector;
        s[12] = ViewFacet.winner.selector;
        s[13] = ViewFacet.countryCount.selector;
        s[14] = ViewFacet.landMask.selector;
        s[15] = ViewFacet.current.selector;
        s[16] = ViewFacet.output.selector;
        s[17] = ViewFacet.upgradeCost.selector;
        s[18] = ViewFacet.oilCost.selector;
        s[19] = ViewFacet.countriesOf.selector;
        s[20] = ViewFacet.country.selector;
        s[21] = ViewFacet.board.selector;
        s[22] = ViewFacet.pendingArmies.selector;
        s[23] = ViewFacet.army.selector;
        s[24] = ViewFacet.armyCount.selector;
        s[25] = ViewFacet.trade.selector;
        s[26] = ViewFacet.tradeCount.selector;
        s[27] = ViewFacet.attackedThisRound.selector;
        s[28] = ViewFacet.distanceKm.selector;
        s[29] = ViewFacet.travel.selector;
    }
}
