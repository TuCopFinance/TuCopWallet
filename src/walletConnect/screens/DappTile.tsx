import { CoreTypes } from '@walletconnect/types'
import React from 'react'
import { Image, StyleSheet } from 'react-native'
import Colors from 'src/styles/colors'

export function dappHost(url: string | undefined) {
  if (!url) {
    return ''
  }
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}

export default function DappTile({
  metadata,
  size,
}: {
  metadata: CoreTypes.Metadata | null | undefined
  size: number
}) {
  const icon = metadata?.icons?.[0] || `${metadata?.url}/favicon.ico`
  return (
    <Image
      source={{ uri: icon }}
      style={[styles.tile, { width: size, height: size, borderRadius: size / 4 }]}
    />
  )
}

const styles = StyleSheet.create({
  tile: {
    backgroundColor: Colors.gray1,
  },
})
