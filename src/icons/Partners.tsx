import * as React from 'react'
import Svg, { Circle, Path } from 'react-native-svg'
import Colors from 'src/styles/colors'

interface Props {
  size?: number
  color?: string
}

export default function Partners({ size = 22, color = Colors.primary }: Props) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle cx={9} cy={8} r={3.2} stroke={color} strokeWidth={1.8} />
      <Path
        d="M3 19.5c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
      />
      <Circle cx={16.5} cy={9} r={2.6} stroke={color} strokeWidth={1.8} />
      <Path
        d="M16.5 14c2.6 0 4.5 1.9 4.5 4.6"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
      />
    </Svg>
  )
}
