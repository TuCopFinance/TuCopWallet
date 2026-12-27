import React from 'react'
import Bank from 'src/icons/Bank'
import Receive from 'src/icons/tab-home/Receive'
import Recharge from 'src/icons/tab-home/Recharge'
import Send from 'src/icons/tab-home/Send'

export type MoneyActionId = 'recharge' | 'withdraw' | 'send' | 'receive'

const ICON_SIZE = 22

// Recargar / Retirar / Enviar / Recibir look the same wherever they appear
// (Inicio and the Pesos / Dolares details).
export function moneyActionIcon(id: MoneyActionId): React.ReactNode {
  switch (id) {
    case 'recharge':
      return <Recharge size={ICON_SIZE} />
    case 'withdraw':
      return <Bank size={ICON_SIZE} />
    case 'send':
      return <Send size={ICON_SIZE} />
    case 'receive':
      return <Receive size={ICON_SIZE} />
  }
}
