import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import ScreenContainer from './ScreenContainer';
import LockedCard from './LockedCard';
import { useAuth } from '../contexts/AuthContext';
import { UNLOCK_THRESHOLD } from '../constants/unlock';
import { typography } from '../constants/typography';

interface LockedScreenProps {
  action: string;
  message: string;
  totalAnswers: number;
}

// Shared locked layout for Home, Circles and People:
// "You belong to: <community>" header, then the LockedCard. Nothing else.
export default function LockedScreen({ action, message, totalAnswers }: LockedScreenProps) {
  const { auth } = useAuth();
  const organization = auth.user?.community?.organization;

  return (
    <ScreenContainer>
      <View style={styles.header}>
        <Text style={styles.subtitle} maxFontSizeMultiplier={typography.maxMultiplier}>
          You belong to:
        </Text>
        <Text
          style={styles.title}
          maxFontSizeMultiplier={typography.maxMultiplier}
          numberOfLines={2}
          adjustsFontSizeToFit
        >
          {organization}
        </Text>
      </View>
      <View style={styles.body}>
        <LockedCard
          action={action}
          message={message}
          remaining={UNLOCK_THRESHOLD - totalAnswers}
        />
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  header: {
    paddingHorizontal: 28,
    paddingTop: 32,
    paddingBottom: 16,
    alignItems: 'center',
  },
  subtitle: {
    fontSize: typography.bodyLarge,
    fontFamily: 'Futura',
    fontWeight: '400',
    color: '#545454',
    marginBottom: 4,
    textAlign: 'center',
  },
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    fontFamily: 'Futura',
    color: '#0277BB',
    textAlign: 'center',
  },
  // Centers the card in the space below the header (bottom padding offsets the tab bar)
  body: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingBottom: 100,
  },
});
