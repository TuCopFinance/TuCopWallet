import React from 'react'
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

export type PhraseCellState = 'filled' | 'empty' | 'wrong'

interface Props {
  words: (string | null)[]
  wrongIndexes?: number[]
  testID?: string
}

export default function PhraseWordGrid({ words, wrongIndexes = [], testID }: Props) {
  const { fontScale } = useWindowDimensions()
  const cellWidth = fontScale > 1.5 ? '48%' : '31.5%'
  return (
    <View style={styles.grid} testID={testID}>
      {words.map((word, index) => {
        const state: PhraseCellState = wrongIndexes.includes(index)
          ? 'wrong'
          : word
            ? 'filled'
            : 'empty'
        return (
          <View
            key={index}
            style={[
              styles.cell,
              state === 'wrong'
                ? styles.cellWrong
                : state === 'filled'
                  ? styles.cellFilled
                  : styles.cellEmpty,
              { width: cellWidth },
            ]}
            testID={testID ? `${testID}/Cell-${index}` : undefined}
            accessibilityLabel={`${index + 1} ${word ?? ''}`}
          >
            <Text style={[styles.number, state === 'wrong' && styles.wrongText]}>{index + 1}</Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit={true}
              style={[styles.word, state === 'wrong' && styles.wrongText]}
            >
              {word ?? ''}
            </Text>
          </View>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: Spacing.Smallest8,
  },
  cell: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Smallest8,
    minHeight: 44,
    paddingHorizontal: Spacing.Smallest8,
    borderRadius: 8,
    borderWidth: 1,
  },
  number: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.black,
  },
  word: {
    ...typeScale.labelSmall,
    color: Colors.black,
    flexShrink: 1,
  },
  wrongText: {
    color: Colors.errorDark,
  },
  cellFilled: {
    backgroundColor: Colors.gray1,
    borderColor: Colors.gray2,
  },
  cellEmpty: {
    backgroundColor: Colors.white,
    borderColor: Colors.gray2,
  },
  cellWrong: {
    backgroundColor: Colors.errorLight,
    borderColor: Colors.error,
    borderWidth: 2,
  },
})
