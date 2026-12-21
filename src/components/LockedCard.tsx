import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { typography } from '../constants/typography';

interface LockedCardProps {
  /** Lower-case thing being unlocked/built, e.g. "unlock your circles" */
  action: string;
  message: string;
  remaining: number;
}

// Shared "locked" message used on Circles, People, Profile and Home.
export default function LockedCard({ action, message, remaining }: LockedCardProps) {
  const navigation = useNavigation<any>();

  return (
    <View style={styles.card}>
      <Text style={styles.headline} maxFontSizeMultiplier={typography.maxMultiplier}>
        Answer {remaining} more {remaining === 1 ? 'question' : 'questions'} to {action}
      </Text>
      <Text style={styles.message}>{message}</Text>
      <TouchableOpacity
        style={styles.button}
        onPress={() => navigation.navigate('Questions', { screen: 'QuestionFlow' })}
        activeOpacity={0.85}
        accessibilityRole="button"
      >
        <Text style={styles.buttonText} maxFontSizeMultiplier={typography.maxMultiplier}>
          Answer a question
        </Text>
        <Feather name="chevron-right" size={15} color="#FFFFFF" />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 24,
    marginBottom: 16,
  },
  headline: {
    fontFamily: 'Futura',
    fontSize: typography.sectionHeader,
    fontWeight: '700',
    color: '#0277BB',
    marginBottom: 6,
    paddingRight: 28,
  },
  message: {
    fontFamily: 'Futura',
    fontSize: typography.body,
    color: '#545454',
    marginBottom: 16,
    lineHeight: 22,
  },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: '#0277BB',
    borderRadius: 20,
    paddingVertical: 10,
    paddingHorizontal: 18,
    gap: 4,
  },
  buttonText: {
    fontFamily: 'Futura',
    fontSize: typography.label,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
